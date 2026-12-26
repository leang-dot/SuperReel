import fs from 'fs'
import crypto from 'crypto'
import { getDb } from '../db'
import { logAudit } from './auditService'
import { createPublishJob, getPublishJob, publishJobNow, DEFAULT_SCHEDULE_TIMEZONE } from './publishService'
import { finalizeAutomationJob, isAutomationTickRunning, recoverAutomationOnStartup, runAutomationTick } from './automationEngineService'

const TICK_MS = 15_000
const STALE_LOCK_MS = 10 * 60 * 1000
let timer: NodeJS.Timeout | null = null
let ticking = false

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
  const raw = String(value || '').trim()
  let date: Date
  const naive = raw.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/)
  if (naive) {
    const [, y, mo, d, h, mi, s] = naive
    const want = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s || '0'))
    date = new Date(want)
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    const parts = Object.fromEntries(fmt.formatToParts(date).filter(p => p.type !== 'literal').map(p => [p.type, p.value])) as any
    const asTz = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second))
    date = new Date(want + (want - asTz))
  } else {
    date = new Date(raw)
  }
  if (Number.isNaN(date.getTime())) throw err('Invalid scheduled date/time.')
  return { date, timezone: tz }
}

export function getSchedulerState() {
  return { running: !!timer, ticking, automationTicking: isAutomationTickRunning(), tickMs: TICK_MS, defaultTimezone: DEFAULT_SCHEDULE_TIMEZONE }
}

export async function listScheduledJobs(filters?: { status?: string; contentType?: string; accountId?: string; pageId?: string; q?: string; from?: string; to?: string }) {
  const db = getDb()
  const where: any = { scheduledAt: { not: null } }
  if (filters?.status && filters.status !== 'all') where.status = filters.status
  if (filters?.contentType && filters.contentType !== 'all') where.contentType = filters.contentType
  if (filters?.accountId && filters.accountId !== 'all') where.accountId = filters.accountId
  if (filters?.pageId && filters.pageId !== 'all') where.items = { some: { pageId: filters.pageId } }
  if (filters?.from) where.scheduledAt = { ...(where.scheduledAt || {}), gte: new Date(filters.from) }
  if (filters?.to) { const d = new Date(filters.to); d.setHours(23, 59, 59, 999); where.scheduledAt = { ...(where.scheduledAt || {}), lte: d } }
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
      scheduledAt: null,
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
  const db = getDb()
  // For stories, createPublishJob marks Requires Manual Action; keep that but ensure scheduledAt/timezone are stored (they are).
  if (job.contentType !== 'story') {
    // ensure scheduled status (createPublishJob sets it for mode scheduled)
  }
  for (const item of (await getPublishJob(job.id)).items) {
    await db.scheduledPost.create({ data: { pageId: item.pageId, mediaId: (job.media?.[0] as any)?.media?.id || (job.media?.[0] as any)?.mediaId || null, contentType: job.contentType, caption: job.caption, hashtags: job.hashtags, scheduledAt: date, timezone: tz, status: job.contentType === 'story' ? 'waiting_for_user_action' : 'pending', lastError: null } }).catch(() => {})
  }
  await logAudit({ accountId: job.accountId, action: 'schedule.created', message: `Scheduled ${job.contentType} for ${date.toISOString()} (${tz})`, metadata: { jobId: job.id, scheduledAt: date.toISOString(), timezone: tz, pages: job.items.length } })
  return getPublishJob(job.id)
}

export async function updateScheduledJob(id: string, input: any) {
  const db = getDb()
  const existing = await getPublishJob(id)
  if (['Uploading', 'Published', 'Manual Completed'].includes(existing.status)) throw err(`Cannot edit a job with status ${existing.status}.`)
  const tz = normalizeTimezone(input.timezone || (existing as any).timezone || DEFAULT_SCHEDULE_TIMEZONE)
  const whenRaw = input.scheduledAt || (existing.scheduledAt ? existing.scheduledAt.toISOString() : '')
  const wantsSchedule = String(input.mode || '').toLowerCase() !== 'draft'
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

  // duplicate prevention for edits/reschedules
  const dedupeKey = crypto.createHash('sha256').update(JSON.stringify({ accountId, contentType: ctype, pageIds: [...uniquePageIds].sort(), mediaIds: [...uniqueMediaIds].sort(), caption: (caption || '').trim(), scheduledAt: date?.toISOString() || '' })).digest('hex')
  const dup = await db.publishJob.findFirst({ where: { id: { not: id }, dedupeKey, createdAt: { gte: new Date(Date.now() - 10 * 60 * 1000) }, status: { in: ['Ready','Uploading','Published','Scheduled'] } }, select: { id: true, status: true } })
  if (dup) throw err(`Possible duplicate prevented. A similar ${ctype} job already exists (${dup.status}). Review Publishing History/Scheduler before saving again.`)

  await db.publishJobMedia.deleteMany({ where: { jobId: id } })
  await db.publishJobItem.deleteMany({ where: { jobId: id } })
  await db.scheduledPost.deleteMany({ where: { pageId: { in: existing.items.map((i:any)=>i.pageId) }, scheduledAt: existing.scheduledAt || undefined, contentType: existing.contentType, caption: existing.caption ?? null } }).catch(()=>{})

  const isDraft = input.mode === 'draft' || (!date)
  const status = isDraft ? 'Draft' : (ctype === 'story' ? 'Requires Manual Action' : 'Scheduled')
  const itemStatus = isDraft ? 'Draft' : (status === 'Scheduled' ? 'Scheduled' : 'Requires Manual Action')
  await db.publishJob.update({
    where: { id },
    data: {
      accountId, contentType: ctype, caption: caption || null, hashtags: hashtags || null, scheduledAt: date, timezone: tz,
      status, lastError: null, lastSchedulerError: null, lockedAt: null, completedAt: null, publishAttemptedAt: null, dedupeKey,
      media: { create: uniqueMediaIds.map((mediaId, idx) => ({ mediaId, sortOrder: idx })) },
      items: { create: pages.map((p) => ({ pageId: p.id, status: itemStatus, errorMessage: itemStatus === 'Requires Manual Action' ? 'Story publishing is manual. This schedule is a reminder/workflow only; SuperReel will not auto-publish it.' : null })) }
    }
  })
  if (date) {
    for (const p of pages) {
      await db.scheduledPost.create({ data: { pageId: p.id, mediaId: uniqueMediaIds[0] || null, contentType: ctype, caption: caption || null, hashtags: hashtags || null, scheduledAt: date, timezone: tz, status: ctype === 'story' ? 'waiting_for_user_action' : 'pending' } }).catch(()=>{})
    }
  }
  await logAudit({ accountId, action: 'schedule.updated', message: `Updated ${isDraft ? 'draft' : 'scheduled'} ${ctype} job`, metadata: { jobId: id, scheduledAt: date?.toISOString() || null, timezone: tz } })
  return getPublishJob(id)
}

export async function cancelScheduledJob(id: string) {
  const db = getDb()
  const job = await getPublishJob(id)
  if (job.status === 'Uploading') throw err('Cannot cancel while uploading.')
  await db.publishJobItem.updateMany({ where: { jobId: id, status: { in: ['Scheduled','Draft','Ready','Failed','Requires Manual Action'] } }, data: { status: 'Cancelled', errorMessage: 'Cancelled by user before scheduled publish.' } })
  await db.publishJob.update({ where: { id }, data: { status: 'Cancelled', completedAt: new Date(), lockedAt: null, lastSchedulerError: null } })
  await db.scheduledPost.updateMany({ where: { pageId: { in: job.items.map((i:any)=>i.pageId) }, scheduledAt: job.scheduledAt || undefined, contentType: job.contentType, caption: job.caption ?? null, status: { in: ['pending','waiting_for_user_action','processing'] } }, data: { status: 'cancelled' } }).catch(()=>{})
  await logAudit({ accountId: job.accountId, action: 'schedule.cancelled', message: `Cancelled scheduled job ${id}`, metadata: { jobId: id } })
  return getPublishJob(id)
}

export async function runSchedulerTick() {
  if (ticking) return { skipped: true, reason: 'tick_in_progress' }
  ticking = true
  const db = getDb()
  const now = new Date()
  try {
    const staleBefore = new Date(Date.now() - STALE_LOCK_MS)
    await db.publishJob.updateMany({ where: { status: 'Uploading', lockedAt: { lt: staleBefore } }, data: { status: 'Failed', lastSchedulerError: 'Scheduler recovered a stale uploading lock. Check Page results before retrying.', lockedAt: null } })
    await db.publishJobItem.updateMany({ where: { status: 'Uploading', job: { lockedAt: null, status: 'Failed' } }, data: { status: 'Failed', errorMessage: 'Scheduler recovered a stale uploading state after restart/crash. No fake success recorded.' } }).catch(()=>{})

    const automation = await runAutomationTick().catch((e) => { console.error('[automation] tick error', e); return { skipped: false, prepared: 0, recovered: 0 } })

    const due = await db.publishJob.findMany({ where: { status: 'Scheduled', scheduledAt: { lte: now }, lockedAt: null }, orderBy: { scheduledAt: 'asc' }, take: 5, select: { id: true, accountId: true, contentType: true, scheduledAt: true } })
    let processed = 0
    for (const job of due) {
      const claimed = await db.publishJob.updateMany({ where: { id: job.id, status: 'Scheduled', lockedAt: null }, data: { lockedAt: new Date(), status: 'Uploading', publishAttemptedAt: new Date(), lastSchedulerError: null, scheduleAttemptCount: { increment: 1 } } })
      if (claimed.count !== 1) continue
      await db.publishJobItem.updateMany({ where: { jobId: job.id, status: { in: ['Scheduled','Ready','Draft'] } }, data: { status: 'Ready', errorMessage: null, errorCode: null } })
      await logAudit({ accountId: job.accountId, action: 'schedule.executing', message: `Scheduler executing ${job.contentType} job ${job.id}`, metadata: { jobId: job.id } })
      try {
        await db.scheduledPost.updateMany({ where: { status: 'pending', scheduledAt: job.scheduledAt || undefined, page: { accountId: job.accountId } }, data: { status: 'processing' } }).catch(()=>{})
        const automationLink = await db.automationTaskExecution.count({ where: { publishJobId: job.id } }).catch(() => 0)
        const result = await publishJobNow(job.id, { scheduled: true, source: automationLink ? 'automation' : 'scheduled' } as any)
        const finalStatus = result.status
        await db.publishJob.update({ where: { id: job.id }, data: { lockedAt: null, lastSchedulerError: null } }).catch(()=>{})
        await finalizeAutomationJob(job.id).catch((e) => console.error('[automation] finalize error', e))
        const mirrorStatus = finalStatus === 'Published' ? 'completed' : finalStatus === 'Failed' ? 'failed' : 'completed'
        await db.scheduledPost.updateMany({ where: { status: { in: ['pending','processing'] }, scheduledAt: job.scheduledAt || undefined, page: { accountId: job.accountId } }, data: { status: mirrorStatus, lastError: finalStatus === 'Failed' ? 'One or more Pages failed. See Publishing History.' : null } }).catch(()=>{})
      } catch (e: any) {
        const msg = e?.message || String(e)
        const code = e?.code
        const automationLink = await db.automationTaskExecution.count({ where: { publishJobId: job.id } }).catch(() => 0)
        const rateLimited = code === 4 || code === 17 || code === 32 || code === 613 || /rate limit|too many calls|request limit/i.test(msg)
        if (rateLimited) {
          const retryAt = new Date(Date.now() + 5 * 60 * 1000)
          await db.publishJob.update({ where: { id: job.id }, data: { status: 'Scheduled', lockedAt: null, completedAt: null, lastError: msg, lastSchedulerError: msg, scheduledAt: retryAt } }).catch(()=>{})
          await db.publishJobItem.updateMany({ where: { jobId: job.id, status: { in: ['Ready','Uploading','Scheduled','Failed'] } }, data: { status: 'Scheduled', errorMessage: `Rate limited by Meta. Scheduler will retry at ${retryAt.toISOString()}.` } }).catch(()=>{})
          await db.scheduledPost.updateMany({ where: { status: { in: ['pending','processing'] }, scheduledAt: job.scheduledAt || undefined, page: { accountId: job.accountId } }, data: { status: 'pending', lastError: msg, scheduledAt: retryAt } }).catch(()=>{})
          await logAudit({ accountId: job.accountId, level: 'warn', action: 'schedule.rate_limited', message: msg, metadata: { jobId: job.id, retryAt: retryAt.toISOString() } }).catch(()=>{})
        } else {
          await db.publishJob.update({ where: { id: job.id }, data: { status: 'Failed', lockedAt: null, completedAt: new Date(), lastError: msg, lastSchedulerError: msg } }).catch(()=>{})
          await db.publishJobItem.updateMany({ where: { jobId: job.id, status: { in: ['Ready','Uploading','Scheduled'] } }, data: { status: 'Failed', errorMessage: msg } }).catch(()=>{})
          await db.scheduledPost.updateMany({ where: { status: { in: ['pending','processing'] }, scheduledAt: job.scheduledAt || undefined, page: { accountId: job.accountId } }, data: { status: 'failed', lastError: msg } }).catch(()=>{})
          await logAudit({ accountId: job.accountId, level: 'error', action: 'schedule.failed', message: msg, metadata: { jobId: job.id } }).catch(()=>{})
        }
        if (automationLink) await finalizeAutomationJob(job.id).catch((e) => console.error('[automation] finalize error', e))
      }
      processed++
    }
    return { skipped: false, processed, automation, at: now.toISOString() }
  } finally {
    ticking = false
  }
}

export async function recoverScheduledJobsOnStartup() {
  const db = getDb()
  const automationRecovered = await recoverAutomationOnStartup().catch((e) => { console.error('[automation] recovery error', e); return 0 })
  const staleBefore = new Date(Date.now() - STALE_LOCK_MS)
  const stuck = await db.publishJob.findMany({ where: { scheduledAt: { not: null }, status: 'Uploading' }, select: { id: true, accountId: true } })
  for (const job of stuck) {
    await db.publishJob.update({ where: { id: job.id }, data: { status: 'Scheduled', lockedAt: null, lastSchedulerError: 'Recovered after app restart. Job will be retried by scheduler.' } }).catch(()=>{})
    await db.publishJobItem.updateMany({ where: { jobId: job.id, status: 'Uploading' }, data: { status: 'Scheduled', errorMessage: 'Recovered after restart; waiting for scheduler retry.' } }).catch(()=>{})
    await logAudit({ accountId: job.accountId, level: 'warn', action: 'schedule.recovered', message: `Recovered interrupted scheduled job ${job.id}`, metadata: { jobId: job.id } }).catch(()=>{})
  }
  await db.publishJob.updateMany({ where: { status: 'Scheduled', lockedAt: { not: null, lt: staleBefore } }, data: { lockedAt: null } }).catch(()=>{})
  return { recovered: stuck.length, automationRecovered }
}

export function startScheduler() {
  if (timer) return
  timer = setInterval(() => { void runSchedulerTick().catch((e) => console.error('[scheduler]', e)) }, TICK_MS)
  ;(timer as any).unref?.()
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
