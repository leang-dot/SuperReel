import fs from 'fs'
import { getDb } from '../db'
import { logAudit } from './auditService'
import {
  buildFinalCaption, cancelPublishJob, checkProcessingReels, computeDedupeKey, createPublishJob, getPublishJob,
  isPublishActive, publishJobNow, recoverInterruptedJobs, DEFAULT_SCHEDULE_TIMEZONE
} from './publishService'
import { finalizeAutomationJob, isAutomationTickRunning, recoverAutomationOnStartup, runAutomationTick } from './automationEngineService'
import { endOfFilterDay, parseZonedTime, startOfFilterDay } from './dateTime'
import { isRateLimitCode } from './metaService'

const TICK_MS = 15_000
const REEL_CHECK_MS = 2 * 60_000
const MAX_SCHEDULE_ATTEMPTS = 5
let timer: NodeJS.Timeout | null = null
let ticking = false
let lastReelCheck = 0

function err(message: string, status = 400): Error & { status: number } {
  const e = new Error(message) as Error & { status: number }
  e.status = status
  return e
}

function normalizeTimezone(tz?: string | null) {
  const v = String(tz || '').trim() || DEFAULT_SCHEDULE_TIMEZONE
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: v }).format(new Date())
    return v
  } catch {
    throw err(`Invalid timezone: ${v}`)
  }
}

function parseScheduleTime(value: string, timezone?: string | null) {
  const tz = normalizeTimezone(timezone)
  const date = parseZonedTime(String(value || '').trim(), tz)
  if (Number.isNaN(date.getTime())) throw err('Invalid scheduled date/time.')
  return { date, timezone: tz }
}

export function getSchedulerState() {
  return { running: !!timer, ticking, automationTicking: isAutomationTickRunning(), tickMs: TICK_MS, defaultTimezone: DEFAULT_SCHEDULE_TIMEZONE }
}

export async function listScheduledJobs(filters?: { status?: string; contentType?: string; accountId?: string; pageId?: string; q?: string; from?: string; to?: string }) {
  const db = getDb()
  // Drafts have no time yet but belong here, otherwise nobody can find them again.
  // Drafts that automation prepares are approved on the Automation page.
  const where: any = { AND: [
    { OR: [{ scheduledAt: { not: null } }, { status: 'Draft' }] },
    { NOT: { status: 'Draft', createdBy: 'automation' } }
  ] }
  if (filters?.status && filters.status !== 'all') where.status = filters.status
  if (filters?.contentType && filters.contentType !== 'all') where.contentType = filters.contentType
  if (filters?.accountId && filters.accountId !== 'all') where.accountId = filters.accountId
  if (filters?.pageId && filters.pageId !== 'all') where.items = { some: { pageId: filters.pageId } }
  if (filters?.from) where.scheduledAt = { ...(where.scheduledAt || {}), gte: startOfFilterDay(filters.from) }
  if (filters?.to) where.scheduledAt = { ...(where.scheduledAt || {}), lte: endOfFilterDay(filters.to) }
  if (filters?.q) {
    const q = filters.q
    where.OR = [
      { caption: { contains: q } }, { hashtags: { contains: q } }, { lastError: { contains: q } }, { lastSchedulerError: { contains: q } },
      { account: { accountName: { contains: q } } }, { items: { some: { page: { pageName: { contains: q } } } } }
    ]
  }
  return db.publishJob.findMany({
    where,
    orderBy: [{ scheduledAt: 'asc' }, { createdAt: 'desc' }],
    include: {
      account: { select: { id: true, accountName: true, connectionStatus: true } },
      media: { include: { media: { select: { id: true, filename: true, originalName: true, mediaType: true, mimeType: true, filePath: true, fileSize: true } } }, orderBy: { sortOrder: 'asc' } },
      items: { include: { page: { select: { id: true, pageId: true, pageName: true, profilePictureUrl: true, accountId: true, connectionStatus: true } } }, orderBy: { createdAt: 'asc' } }
    },
    take: 500
  })
}

export async function createScheduledJob(input: any) {
  const tz = normalizeTimezone(input.timezone || DEFAULT_SCHEDULE_TIMEZONE)
  const saveAsDraft = input.mode === 'draft' || (!input.scheduledAt && input.mode !== 'schedule')
  if (saveAsDraft) {
    const job = await createPublishJob({
      accountId: String(input.accountId || ''),
      pageIds: Array.isArray(input.pageIds) ? input.pageIds : [],
      contentType: input.contentType,
      mediaIds: Array.isArray(input.mediaIds) ? input.mediaIds : [],
      caption: typeof input.caption === 'string' ? input.caption : '',
      hashtags: typeof input.hashtags === 'string' ? input.hashtags : '',
      scheduledAt: input.scheduledAt ? parseScheduleTime(input.scheduledAt, tz).date.toISOString() : null,
      mode: 'draft',
      timezone: tz
    } as any)
    await logAudit({ accountId: job.accountId, action: 'schedule.draft_created', message: `Saved ${job.contentType} draft`, metadata: { jobId: job.id } })
    return getPublishJob(job.id)
  }
  if (!input.scheduledAt) throw err('Scheduled date/time is required.')
  const { date } = parseScheduleTime(input.scheduledAt, tz)
  if (date.getTime() < Date.now() - 30_000) throw err('Scheduled time must be in the future.')
  const job = await createPublishJob({
    accountId: String(input.accountId || ''),
    pageIds: Array.isArray(input.pageIds) ? input.pageIds : [],
    contentType: input.contentType,
    mediaIds: Array.isArray(input.mediaIds) ? input.mediaIds : [],
    caption: typeof input.caption === 'string' ? input.caption : '',
    hashtags: typeof input.hashtags === 'string' ? input.hashtags : '',
    scheduledAt: date.toISOString(),
    mode: 'scheduled',
    timezone: tz
  } as any)
  await logAudit({ accountId: job.accountId, action: 'schedule.created', message: `Scheduled ${job.contentType} for ${date.toISOString()} (${tz})`, metadata: { jobId: job.id, scheduledAt: date.toISOString(), timezone: tz, pages: job.items.length } })
  return getPublishJob(job.id)
}

export async function updateScheduledJob(id: string, input: any) {
  const db = getDb()
  const existing = await getPublishJob(id)
  if (['Uploading', 'Published', 'Manual Completed'].includes(existing.status) || isPublishActive(id)) throw err(`Cannot edit a job with status ${existing.status}.`)
  if (existing.createdBy === 'automation') throw err('This post belongs to an automation task. Edit the task instead.')
  if (existing.items.some((i) => ['Published', 'Needs Verification'].includes(i.status))) {
    throw err('This post is already on at least one Page, so it cannot be rescheduled. Use Retry for the failed Pages.')
  }
  const tz = normalizeTimezone(input.timezone || (existing as any).timezone || DEFAULT_SCHEDULE_TIMEZONE)
  const wantsSchedule = String(input.mode || '').toLowerCase() !== 'draft'
  const clearsTime = !wantsSchedule && 'scheduledAt' in input && !input.scheduledAt
  const whenRaw = clearsTime ? '' : input.scheduledAt || (existing.scheduledAt ? existing.scheduledAt.toISOString() : '')
  if (!whenRaw && wantsSchedule) throw err('Scheduled date/time is required.')
  const parsed = whenRaw ? parseScheduleTime(typeof whenRaw === 'string' ? whenRaw : new Date(whenRaw).toISOString(), tz) : null
  const date = parsed?.date || null
  if (date && date.getTime() < Date.now() - 30_000 && wantsSchedule) throw err('Scheduled time must be in the future.')

  const accountId = String(input.accountId || existing.accountId)
  const pageIds: string[] = Array.isArray(input.pageIds) ? input.pageIds.map((x: any) => String(x)) : existing.items.map((i: any) => String(i.pageId))
  const mediaIds: string[] = Array.isArray(input.mediaIds) ? input.mediaIds.map((x: any) => String(x)) : existing.media.map((m: any) => String(m.mediaId))
  const caption = typeof input.caption === 'string' ? input.caption : (existing.caption || '')
  const hashtags = typeof input.hashtags === 'string' ? input.hashtags : (existing.hashtags || '')
  const contentType = (input.contentType || existing.contentType) as 'reel'|'picture'|'story'

  const account = await db.facebookAccount.findUnique({ where: { id: accountId } })
  if (!account) throw err('Account not found', 404)
  const uniquePageIds = Array.from(new Set(pageIds))
  const uniqueMediaIds = Array.from(new Set(mediaIds))
  const pages = await db.facebookPage.findMany({ where: { id: { in: uniquePageIds }, accountId } })
  if (pages.length !== uniquePageIds.length) throw err('One or more selected Pages are invalid for the selected account.')
  const media = await db.mediaFile.findMany({ where: { id: { in: uniqueMediaIds } } })
  if (media.length !== uniqueMediaIds.length) throw err('One or more selected media files were not found.')
  const ctype = contentType as 'reel'|'picture'|'story'
  if (!['reel','picture','story'].includes(ctype)) throw err('Invalid content type.')
  if (ctype === 'reel') { if (media.length !== 1 || media[0].mediaType !== 'video') throw err('Reels require exactly one video.'); if (!fs.existsSync(media[0].filePath)) throw err('Selected video file is missing from disk.') }
  if (ctype === 'picture') { if (media.length < 1 || media.length > 10) throw err('Picture posts require 1-10 images.'); if (media.some(m=>m.mediaType!=='image')) throw err('Picture posts only support images.'); for(const m of media){ if(!fs.existsSync(m.filePath)) throw err(`Selected image is missing from disk: ${m.filename}`) } }
  if (ctype === 'story') { if (media.length !== 1 || !['image','video'].includes(media[0].mediaType)) throw err('Stories require one image or video.'); if (!fs.existsSync(media[0].filePath)) throw err('Selected media file is missing from disk.') }

  const isDraft = !wantsSchedule || !date
  const dedupeKey = computeDedupeKey({ accountId, contentType: ctype, pageIds: uniquePageIds, mediaIds: uniqueMediaIds, caption: buildFinalCaption(caption, hashtags), scheduledAt: date?.toISOString() })
  if (!isDraft) {
    const dup = await db.publishJob.findFirst({ where: { id: { not: id }, dedupeKey, createdAt: { gte: new Date(Date.now() - 10 * 60 * 1000) }, status: { in: ['Ready','Uploading','Published','Scheduled'] } }, select: { id: true, status: true } })
    if (dup) throw err(`Possible duplicate prevented. A similar ${ctype} job already exists (${dup.status}). Review Publishing History/Scheduler before saving again.`)
  }

  const status = isDraft ? 'Draft' : (ctype === 'story' ? 'Requires Manual Action' : 'Scheduled')
  await db.$transaction(async (tx) => {
    // The scheduler may have started this job since we read it.
    const claimed = await tx.publishJob.updateMany({
      where: { id, status: existing.status },
      data: {
        accountId, contentType: ctype, caption: caption || null, hashtags: hashtags || null, scheduledAt: date, timezone: tz,
        status, lastError: null, lastSchedulerError: null, lockedAt: null, completedAt: null, publishAttemptedAt: null, scheduleAttemptCount: 0, dedupeKey
      }
    })
    if (claimed.count !== 1) throw err('This post just changed. Refresh and try again.', 409)
    await tx.publishJobMedia.deleteMany({ where: { jobId: id } })
    await tx.publishJobItem.deleteMany({ where: { jobId: id } })
    await tx.publishJobMedia.createMany({ data: uniqueMediaIds.map((mediaId, idx) => ({ jobId: id, mediaId, sortOrder: idx })) })
    await tx.publishJobItem.createMany({
      data: pages.map((p) => ({ jobId: id, pageId: p.id, status, errorMessage: status === 'Requires Manual Action' ? 'Story publishing is manual. This schedule is a reminder/workflow only; SuperReel will not auto-publish it.' : null }))
    })
  })
  await logAudit({ accountId, action: 'schedule.updated', message: `Updated ${isDraft ? 'draft' : 'scheduled'} ${ctype} job`, metadata: { jobId: id, scheduledAt: date?.toISOString() || null, timezone: tz } })
  return getPublishJob(id)
}

export async function cancelScheduledJob(id: string) {
  const job = await cancelPublishJob(id)
  await logAudit({ accountId: job.accountId, action: 'schedule.cancelled', message: `Cancelled scheduled job ${id}`, metadata: { jobId: id } })
  return job
}

/** Meta asked us to slow down. Only the Pages that hit the limit wait and try again. */
async function rescheduleIfRateLimited(job: Awaited<ReturnType<typeof getPublishJob>>): Promise<boolean> {
  const limited = job.items.filter((i) => i.status === 'Failed' && isRateLimitCode(i.errorCode))
  if (!limited.length || job.scheduleAttemptCount >= MAX_SCHEDULE_ATTEMPTS) return false
  const retryAt = new Date(Date.now() + 5 * 60_000 * 2 ** Math.max(0, job.scheduleAttemptCount - 1))
  const message = `Facebook's rate limit was reached. SuperReel will try again at ${retryAt.toISOString()}.`
  const db = getDb()
  await db.$transaction([
    db.publishJobItem.updateMany({ where: { id: { in: limited.map((i) => i.id) } }, data: { status: 'Scheduled', errorMessage: message } }),
    db.publishJob.update({ where: { id: job.id }, data: { status: 'Scheduled', scheduledAt: retryAt, completedAt: null, lockedAt: null, lastError: message, lastSchedulerError: message } })
  ])
  await logAudit({ accountId: job.accountId, level: 'warn', action: 'schedule.rate_limited', message, metadata: { jobId: job.id, retryAt: retryAt.toISOString() } }).catch(() => undefined)
  return true
}

async function runDueJob(job: { id: string; accountId: string; contentType: string; createdBy: string }) {
  const db = getDb()
  await logAudit({ accountId: job.accountId, action: 'schedule.executing', message: `Scheduler executing ${job.contentType} job ${job.id}`, metadata: { jobId: job.id } })
  try {
    const result = await publishJobNow(job.id, { scheduled: true, source: job.createdBy === 'automation' ? 'automation' : 'scheduled' })
    await rescheduleIfRateLimited(result)
  } catch (e: any) {
    if (e?.status === 409) return // Closing: the job stays queued for the next launch.
    const message = e?.message || String(e)
    // Only a job that never started is failed here; publishJobNow settles the ones it started.
    const failed = await db.publishJob.updateMany({ where: { id: job.id, status: 'Scheduled' }, data: { status: 'Failed', lockedAt: null, completedAt: new Date(), lastError: message, lastSchedulerError: message } })
    if (failed.count) await db.publishJobItem.updateMany({ where: { jobId: job.id, status: { in: ['Ready', 'Scheduled'] } }, data: { status: 'Failed', errorMessage: message } })
    await logAudit({ accountId: job.accountId, level: 'error', action: 'schedule.failed', message, metadata: { jobId: job.id } }).catch(() => undefined)
  }
  await finalizeAutomationJob(job.id).catch((e) => console.error('[automation] finalize error', e))
}

export async function runSchedulerTick(options?: { checkReels?: boolean }) {
  if (ticking) return { skipped: true, reason: 'tick_in_progress' }
  ticking = true
  const db = getDb()
  const now = new Date()
  try {
    await recoverInterruptedJobs().catch((e) => console.error('[scheduler] recovery error', e))
    if (options?.checkReels || Date.now() - lastReelCheck > REEL_CHECK_MS) {
      lastReelCheck = Date.now()
      await checkProcessingReels().catch((e) => console.error('[scheduler] reel check error', e))
    }
    const automation = await runAutomationTick().catch((e) => { console.error('[automation] tick error', e); return { skipped: false, prepared: 0, recovered: 0 } })

    const due = await db.publishJob.findMany({
      // A fresh time, so what automation queued a moment ago goes out in this same tick.
      where: { status: 'Scheduled', scheduledAt: { lte: new Date() } },
      orderBy: { scheduledAt: 'asc' },
      take: 5,
      select: { id: true, accountId: true, contentType: true, createdBy: true }
    })
    for (const job of due) await runDueJob(job)
    return { skipped: false, processed: due.length, automation, at: now.toISOString() }
  } finally {
    ticking = false
  }
}

export async function recoverScheduledJobsOnStartup() {
  // Also reachable from the API: never "recover" work that this process is doing right now.
  if (ticking || isAutomationTickRunning()) return { recovered: 0, automationRecovered: 0 }
  const automationRecovered = await recoverAutomationOnStartup().catch((e) => { console.error('[automation] recovery error', e); return 0 })
  const recovered = await recoverInterruptedJobs()
  return { recovered, automationRecovered }
}

export function startScheduler() {
  if (timer) return
  timer = setInterval(() => { void runSchedulerTick().catch((e) => console.error('[scheduler]', e)) }, TICK_MS)
  timer.unref?.()
  void runSchedulerTick().catch((e) => console.error('[scheduler]', e))
}

export function stopScheduler() {
  if (timer) { clearInterval(timer); timer = null }
}

/** Stops the timer and waits for an in-flight scheduler/automation tick to finish. */
export async function stopSchedulerGracefully(timeoutMs = 30_000) {
  stopScheduler()
  const started = Date.now()
  while ((ticking || isAutomationTickRunning()) && Date.now() - started < timeoutMs) {
    await new Promise<void>((resolve) => setTimeout(resolve, 100))
  }
  return !ticking && !isAutomationTickRunning()
}
