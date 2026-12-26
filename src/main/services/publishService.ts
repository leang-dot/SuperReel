import fs from 'fs'
import crypto from 'crypto'
import { getDb } from '../db'
import { logAudit } from './auditService'
import { decryptSecret } from './cryptoService'
import {
  getReelState,
  getStoryPublishingCapability,
  MetaApiError,
  publishMultiPhotoFeed,
  publishPhotoToPage,
  publishReelToPage,
  type ReelState
} from './metaService'
import { endOfFilterDay, startOfFilterDay } from './dateTime'

export type PublishContentType = 'reel' | 'picture' | 'story'
export type PublishStatus = 'Draft' | 'Ready' | 'Uploading' | 'Published' | 'Failed' | 'Cancelled' | 'Requires Manual Action' | 'Manual Completed' | 'Scheduled' | 'Needs Verification'

export const DEFAULT_SCHEDULE_TIMEZONE = process.env.DEFAULT_TIMEZONE || 'Asia/Phnom_Penh'

function err(message: string, status = 400): Error & { status: number } {
  const e = new Error(message) as Error & { status: number }
  e.status = status
  return e
}

/** The text sent to Meta. Caption and hashtags are stored apart so both stay editable. */
export function buildFinalCaption(caption?: string | null, hashtags?: string | null): string {
  const c = String(caption || '').trim()
  const h = String(hashtags || '')
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => (t.startsWith('#') ? t : `#${t.replace(/^#+/, '')}`))
    .join(' ')
  if (!h) return c
  if (!c) return h
  const lower = c.toLowerCase()
  const extra = h.split(/\s+/).filter((tag) => !lower.includes(tag.toLowerCase()))
  return extra.length ? `${c}\n\n${extra.join(' ')}` : c
}

function normalizeHashtags(value?: string | null): string | null {
  const raw = String(value || '').trim()
  if (!raw) return null
  const tags = raw
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => (t.startsWith('#') ? t : `#${t.replace(/^#+/, '')}`))
  const uniq = [...new Set(tags)]
  return uniq.length ? uniq.join(' ') : null
}

export function computeDedupeKey(input: { accountId: string; contentType: string; pageIds: string[]; mediaIds: string[]; caption: string; scheduledAt?: string }) {
  const payload = JSON.stringify({
    accountId: input.accountId,
    contentType: input.contentType,
    pageIds: [...input.pageIds].sort(),
    mediaIds: [...input.mediaIds].sort(),
    caption: input.caption.trim(),
    scheduledAt: input.scheduledAt || ''
  })
  return crypto.createHash('sha256').update(payload).digest('hex')
}

function summarizeJobStatus(itemStatuses: string[]): PublishStatus {
  if (itemStatuses.length === 0) return 'Draft'
  const all = (s: string) => itemStatuses.every((x) => x === s)
  const any = (s: string) => itemStatuses.some((x) => x === s)
  if (all('Cancelled')) return 'Cancelled'
  if (all('Published')) return 'Published'
  if (all('Draft')) return 'Draft'
  if (all('Ready')) return 'Ready'
  if (all('Scheduled')) return 'Scheduled'
  if (all('Requires Manual Action')) return 'Requires Manual Action'
  if (all('Manual Completed')) return 'Manual Completed'
  if (any('Uploading')) return 'Uploading'
  if (any('Scheduled')) return 'Scheduled'
  if (any('Ready') || any('Draft')) return any('Published') || any('Failed') || any('Requires Manual Action') ? 'Uploading' : (all('Ready') ? 'Ready' : 'Draft')
  if (any('Needs Verification')) return 'Needs Verification'
  if (any('Published') && (any('Failed') || any('Requires Manual Action'))) return 'Failed'
  if (any('Manual Completed')) return 'Manual Completed'
  if (any('Failed')) return 'Failed'
  if (any('Requires Manual Action')) return 'Requires Manual Action'
  if (any('Published')) return 'Published'
  return 'Draft'
}

async function getAccountOrThrow(accountId: string) {
  const db = getDb()
  const account = await db.facebookAccount.findUnique({
    where: { id: accountId },
    select: { id: true, accountName: true, connectionStatus: true, encryptedAccessToken: true, tokenExpiresAt: true, scopes: true, lastErrorMessage: true }
  })
  if (!account) throw err('Account not found', 404)
  return account
}

function ensureAccountPublishReady(account: { connectionStatus: string; encryptedAccessToken: string | null; tokenExpiresAt: Date | null; scopes: string | null }) {
  if (account.connectionStatus !== 'connected') throw err(`Account is not connected (${account.connectionStatus}). Connect Meta first.`)
  if (!account.encryptedAccessToken) throw err('Account token is missing. Reconnect the account.')
  if (account.tokenExpiresAt && account.tokenExpiresAt.getTime() < Date.now()) {
    throw err('Account token has expired. Reconnect the account before publishing.')
  }
  let scopes: string[] = []
  try { scopes = JSON.parse(account.scopes || '[]') } catch { scopes = [] }
  const missing = ['pages_manage_posts'].filter((s) => !scopes.includes(s))
  if (missing.length) throw err(`Missing required permission(s): ${missing.join(', ')}. Reconnect account and grant permissions.`)
}

async function getPagesOrThrow(accountId: string, pageIds: string[]) {
  const db = getDb()
  const unique = [...new Set(pageIds.filter(Boolean))]
  if (unique.length === 0) throw err('Select at least one Page.')
  const pages = await db.facebookPage.findMany({
    where: { id: { in: unique }, accountId },
    select: { id: true, pageId: true, pageName: true, encryptedPageToken: true, connectionStatus: true, accountId: true, lastErrorMessage: true }
  })
  if (pages.length !== unique.length) throw err('One or more selected Pages are invalid or do not belong to the selected account.')
  return pages
}

async function getMediaOrThrow(mediaIds: string[]) {
  const db = getDb()
  const unique = [...new Set(mediaIds.filter(Boolean))]
  if (unique.length === 0) return [] as any[]
  const files = await db.mediaFile.findMany({ where: { id: { in: unique } } })
  if (files.length !== unique.length) throw err('One or more selected media files were not found.')
  const byId = new Map(files.map((f) => [f.id, f]))
  return unique.map((id) => byId.get(id)!)
}

function validateMediaForContentType(contentType: PublishContentType, media: any[]) {
  if (contentType === 'reel') {
    if (media.length !== 1) throw err('Select exactly one video for a Reel.')
    if (media[0].mediaType !== 'video') throw err('Reels require a video file.')
    if (!fs.existsSync(media[0].filePath)) throw err('Selected video file is missing from disk.')
    if (fs.statSync(media[0].filePath).size <= 0) throw err('Selected video file is empty.')
  }
  if (contentType === 'picture') {
    if (media.length < 1) throw err('Select at least one image for a picture post.')
    if (media.length > 10) throw err('Select up to 10 images for a picture post.')
    for (const m of media) {
      if (m.mediaType !== 'image') throw err('Picture posts only support image files.')
      if (!fs.existsSync(m.filePath)) throw err(`Selected image is missing from disk: ${m.filename}`)
    }
  }
  if (contentType === 'story') {
    if (media.length !== 1) throw err('Select exactly one image or video for a Story.')
    if (!['image', 'video'].includes(media[0].mediaType)) throw err('Stories support image or video media only.')
    if (!fs.existsSync(media[0].filePath)) throw err('Selected media file is missing from disk.')
  }
}

function safeErrorMessage(e: unknown): string {
  if (e instanceof MetaApiError) {
    const parts = [e.message]
    if (e.code) parts.push(`code=${e.code}`)
    if (e.subcode) parts.push(`subcode=${e.subcode}`)
    return parts.join(' ')
  }
  if (e instanceof Error) return e.message
  return String(e)
}

function metaErrorCode(e: unknown): string | null {
  if (e instanceof MetaApiError) {
    if (e.isRateLimited) return String(e.code)
    if (e.subcode) return String(e.subcode)
    if (e.code) return String(e.code)
  }
  return null
}

const jobInclude = {
  account: { select: { id: true, accountName: true, connectionStatus: true } },
  media: { include: { media: { select: { id: true, filename: true, originalName: true, mediaType: true, mimeType: true, filePath: true, fileSize: true } } }, orderBy: { sortOrder: 'asc' as const } },
  items: {
    include: {
      page: { select: { id: true, pageId: true, pageName: true, profilePictureUrl: true, accountId: true, connectionStatus: true } },
      history: { orderBy: { createdAt: 'desc' as const }, take: 5 }
    },
    orderBy: { createdAt: 'asc' as const }
  }
} as const

export async function listPublishJobs(filters?: { status?: string; contentType?: string; accountId?: string; pageId?: string; q?: string; from?: string; to?: string }) {
  const db = getDb()
  const where: any = {}
  if (filters?.status && filters.status !== 'all') where.status = filters.status
  if (filters?.contentType && filters.contentType !== 'all') where.contentType = filters.contentType
  if (filters?.accountId && filters.accountId !== 'all') where.accountId = filters.accountId
  if (filters?.pageId && filters.pageId !== 'all') where.items = { some: { pageId: filters.pageId } }
  if (filters?.from || filters?.to) {
    where.createdAt = {}
    if (filters.from) where.createdAt.gte = startOfFilterDay(filters.from)
    if (filters.to) where.createdAt.lte = endOfFilterDay(filters.to)
  }
  if (filters?.q) {
    const q = filters.q
    where.OR = [
      { caption: { contains: q } },
      { hashtags: { contains: q } },
      { lastError: { contains: q } },
      { account: { accountName: { contains: q } } },
      { items: { some: { page: { pageName: { contains: q } } } } }
    ]
  }
  return db.publishJob.findMany({ where, orderBy: { createdAt: 'desc' }, include: jobInclude, take: 200 })
}

export async function getPublishJob(id: string) {
  const db = getDb()
  const job = await db.publishJob.findUnique({ where: { id }, include: jobInclude })
  if (!job) throw err('Publish job not found', 404)
  return job
}

/** Internal only: includes encrypted Page tokens, so never send the result to the renderer. */
async function getJobWithTokens(id: string) {
  const job = await getDb().publishJob.findUnique({
    where: { id },
    include: {
      media: { include: { media: true }, orderBy: { sortOrder: 'asc' } },
      items: { include: { page: true }, orderBy: { createdAt: 'asc' } }
    }
  })
  if (!job) throw err('Publish job not found', 404)
  return job
}

export async function createPublishJob(input: {
  accountId: string
  pageIds: string[]
  contentType: PublishContentType
  mediaIds: string[]
  caption?: string
  hashtags?: string
  scheduledAt?: string | null
  mode?: 'draft' | 'ready' | 'scheduled'
  confirm?: boolean
  timezone?: string | null
}) {
  const db = getDb()
  const contentType = input.contentType
  if (!['reel', 'picture', 'story'].includes(contentType)) throw err('Invalid content type.')
  const account = await getAccountOrThrow(input.accountId)
  const pages = await getPagesOrThrow(account.id, input.pageIds || [])
  const media = await getMediaOrThrow(input.mediaIds || [])
  validateMediaForContentType(contentType, media)

  const caption = String(input.caption || '').trim()
  const hashtags = normalizeHashtags(input.hashtags)
  const timezone = (input.timezone || DEFAULT_SCHEDULE_TIMEZONE || 'Asia/Phnom_Penh').trim() || 'Asia/Phnom_Penh'
  try { new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date()) } catch { throw err('Invalid timezone.') }
  const scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : null
  if (scheduledAt && Number.isNaN(scheduledAt.getTime())) throw err('Invalid scheduled time.')
  if (scheduledAt && input.mode !== 'draft' && scheduledAt.getTime() < Date.now() - 60_000) throw err('Scheduled time must be in the future.')

  const dedupeKey = computeDedupeKey({ accountId: account.id, contentType, pageIds: pages.map((p) => p.id), mediaIds: media.map((m) => m.id), caption: buildFinalCaption(caption, hashtags), scheduledAt: scheduledAt?.toISOString() || '' })
  const recentDuplicate = await db.publishJob.findFirst({
    where: {
      dedupeKey,
      createdAt: { gte: new Date(Date.now() - 10 * 60 * 1000) },
      status: { in: ['Ready', 'Uploading', 'Published', 'Scheduled'] }
    },
    select: { id: true, status: true, createdAt: true }
  })
  if (recentDuplicate) {
    throw err(`Possible duplicate prevented. A similar ${contentType} job was created recently (${recentDuplicate.status}). Review Publishing History/Scheduler before publishing again.`)
  }

  const mode: PublishStatus = input.mode === 'draft' ? 'Draft' : input.mode === 'scheduled' ? 'Scheduled' : 'Ready'
  let itemStatus: PublishStatus = mode
  let jobStatus: PublishStatus = mode
  let lastError: string | null = null
  if (mode === 'Scheduled' && !scheduledAt) throw err('Scheduled date/time is required for scheduled jobs.')
  if (mode === 'Scheduled' && contentType !== 'story' && scheduledAt && scheduledAt.getTime() < Date.now() - 30_000) throw err('Scheduled time must be in the future.')

  if (contentType === 'story') {
    const cap = getStoryPublishingCapability()
    itemStatus = 'Requires Manual Action'
    jobStatus = 'Requires Manual Action'
    lastError = cap.reason
  } else if (mode === 'Scheduled') {
    itemStatus = 'Scheduled'
    jobStatus = 'Scheduled'
  }

  const job = await db.publishJob.create({
    data: {
      accountId: account.id,
      contentType,
      caption: caption || null,
      hashtags,
      status: jobStatus,
      scheduledAt,
      timezone,
      dedupeKey,
      lastError,
      media: { create: media.map((m, idx) => ({ mediaId: m.id, sortOrder: idx })) },
      items: { create: pages.map((p) => ({ pageId: p.id, status: itemStatus, errorMessage: itemStatus === 'Requires Manual Action' ? lastError : null })) }
    },
    include: jobInclude
  })

  await logAudit({
    accountId: account.id,
    action: 'publishing.job_created',
    message: `Created ${contentType} publishing job for ${pages.length} Page(s)`,
    metadata: { jobId: job.id, contentType, pageCount: pages.length, mediaCount: media.length, status: job.status }
  })

  return job
}

async function refreshJobStatus(jobId: string) {
  const db = getDb()
  const items = await db.publishJobItem.findMany({ where: { jobId }, select: { status: true } })
  const status = summarizeJobStatus(items.map((i) => i.status))
  const patch: any = { status }
  if (status === 'Published' || status === 'Failed' || status === 'Cancelled' || status === 'Requires Manual Action' || status === 'Manual Completed' || status === 'Needs Verification') {
    patch.completedAt = new Date()
  }
  await db.publishJob.update({ where: { id: jobId }, data: patch })
  return getPublishJob(jobId)
}

function canPublishNow(job: any, options?: { scheduled?: boolean }): { ok: boolean; reason?: string } {
  if (job.contentType === 'story') return { ok: false, reason: getStoryPublishingCapability().reason }
  if (job.scheduledAt && job.status !== 'Draft' && new Date(job.scheduledAt).getTime() > Date.now() && !options?.scheduled) {
    return { ok: false, reason: 'This job is scheduled for the future. Wait until the scheduled time or edit the schedule.' }
  }
  if (!job.items.some((i: any) => ['Ready', 'Failed', 'Draft', 'Scheduled'].includes(i.status))) {
    return { ok: false, reason: `Job cannot be published from status ${job.status}.` }
  }
  return { ok: true }
}

type PublishSource = 'manual' | 'scheduled' | 'automation'
type PublishOptions = { scheduled?: boolean; confirm?: boolean; source?: PublishSource }
type ItemOutcome =
  | { status: 'Published'; postId: string | null; postUrl: string | null }
  | { status: 'Failed'; message: string; code: string | null }
  | { status: 'Needs Verification'; message: string }

const ALREADY_PUBLISHING = 'This job is already uploading/publishing. Wait for it to finish.'
const REEL_CHECK_INTERVAL_MS = 3_000
const REEL_CHECK_TIMEOUT_MS = 60_000

/** Jobs being sent to Meta by this process right now. Recovery and cancel must leave them alone. */
const activeJobs = new Set<string>()
let draining = false

export function isPublishActive(jobId: string): boolean {
  return activeJobs.has(jobId)
}

export function activePublishJobIds(): string[] {
  return [...activeJobs]
}

/** Called on quit: finish the Page in progress, start no new ones. */
export async function drainPublishing(timeoutMs = 60_000): Promise<boolean> {
  draining = true
  const started = Date.now()
  while (activeJobs.size && Date.now() - started < timeoutMs) {
    await new Promise<void>((resolve) => setTimeout(resolve, 100))
  }
  return activeJobs.size === 0
}

export function resumePublishing(): void {
  draining = false
}

/** True when Meta may have accepted the post although we never got a clear answer. */
function isUncertainFailure(e: unknown, committed: boolean): boolean {
  if (!committed) return false
  if (e instanceof MetaApiError) return !e.code
  const code = (e as any)?.cause?.code || (e as any)?.code
  const neverSent = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT', 'ENOENT', 'EACCES', 'EBUSY']
  return !neverSent.includes(code)
}

async function waitForReel(videoId: string, pageToken: string): Promise<ReelState> {
  const started = Date.now()
  while (true) {
    // A failed status check says nothing about the Reel, so keep asking.
    const reel = await getReelState(videoId, pageToken).catch((): ReelState => ({ state: 'processing' }))
    if (reel.state !== 'processing' || draining || Date.now() - started > REEL_CHECK_TIMEOUT_MS) return reel
    await new Promise<void>((resolve) => setTimeout(resolve, REEL_CHECK_INTERVAL_MS))
  }
}

async function sendReel(item: any, media: any, caption: string, pageToken: string, onCommit: () => void): Promise<ItemOutcome> {
  const { videoId } = await publishReelToPage({
    pageId: item.page.pageId,
    pageToken,
    filePath: media.filePath,
    fileSize: fs.statSync(media.filePath).size,
    description: caption,
    videoState: 'PUBLISHED',
    onVideoCreated: async (id) => {
      await getDb().publishJobItem.update({ where: { id: item.id }, data: { platformPostId: id } })
    },
    onCommit
  })
  const reel = await waitForReel(videoId, pageToken)
  if (reel.state === 'failed') return { status: 'Failed', message: reel.message || 'Facebook could not process this Reel.', code: 'reel_processing_failed' }
  if (reel.state === 'processing') return { status: 'Needs Verification', message: 'Facebook accepted this Reel and is still processing it. SuperReel keeps checking for 24 hours.' }
  return { status: 'Published', postId: videoId, postUrl: `https://www.facebook.com/${videoId}` }
}

async function sendPictures(item: any, media: any[], caption: string, pageToken: string, onCommit: () => void): Promise<ItemOutcome> {
  const pageId = item.page.pageId
  let postId: string | undefined
  if (media.length === 1) {
    onCommit()
    const result = await publishPhotoToPage({ pageId, pageToken, filePath: media[0].filePath, caption, published: true })
    postId = result.post_id || result.id
  } else {
    // Multi-photo: upload unpublished photos, then attach them to one feed post.
    const attachedIds: string[] = []
    for (const photo of media) {
      const uploaded = await publishPhotoToPage({ pageId, pageToken, filePath: photo.filePath, published: false })
      if (!uploaded.id) throw new MetaApiError('Meta did not return a photo ID for an uploaded image.')
      attachedIds.push(uploaded.id)
    }
    onCommit()
    postId = (await publishMultiPhotoFeed({ pageId, pageToken, attachedMediaIds: attachedIds, caption })).id
  }
  return { status: 'Published', postId: postId || null, postUrl: postId ? `https://www.facebook.com/${postId}` : null }
}

async function sendItem(job: any, item: any): Promise<ItemOutcome> {
  const media = job.media.map((m: any) => m.media)
  const caption = buildFinalCaption(job.caption, job.hashtags)
  let committed = false
  const onCommit = () => { committed = true }
  try {
    if (!media.length) throw err('The media for this post is missing. Edit the post and select media again.')
    if (!item.page.encryptedPageToken) throw err('Page access token is missing. Re-sync the account Pages before publishing.')
    const pageToken = decryptSecret(item.page.encryptedPageToken)
    if (!pageToken) throw err('Stored Page token could not be decrypted. Re-sync Pages.')
    return job.contentType === 'reel'
      ? await sendReel(item, media[0], caption, pageToken, onCommit)
      : await sendPictures(item, media, caption, pageToken, onCommit)
  } catch (e) {
    const message = safeErrorMessage(e)
    if (isUncertainFailure(e, committed)) {
      return { status: 'Needs Verification', message: `Facebook did not confirm this post (${message}). Check the Page before you retry, because it may already be live.` }
    }
    return { status: 'Failed', message, code: metaErrorCode(e) }
  }
}

/** The post may already be live, so a busy database must not turn it into a "failure". */
async function saveItem(itemId: string, data: any): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await getDb().publishJobItem.update({ where: { id: itemId }, data })
      return
    } catch (e) {
      if (attempt >= 5) throw e
      await new Promise<void>((resolve) => setTimeout(resolve, 300 * attempt))
    }
  }
}

async function recordOutcome(job: any, item: any, outcome: ItemOutcome, source: PublishSource, note?: string): Promise<void> {
  if (outcome.status === 'Published') {
    await saveItem(item.id, { status: 'Published', platformPostId: outcome.postId, postUrl: outcome.postUrl, publishedAt: new Date(), errorMessage: null, errorCode: null })
  } else if (outcome.status === 'Failed') {
    await saveItem(item.id, { status: 'Failed', platformPostId: null, errorMessage: outcome.message, errorCode: outcome.code })
  } else {
    await saveItem(item.id, { status: 'Needs Verification', errorMessage: outcome.message, errorCode: null })
    return // History only records results that are known.
  }
  const published = outcome.status === 'Published'
  await getDb().publishingHistory.create({
    data: {
      pageId: item.pageId,
      mediaId: job.media[0]?.media?.id || null,
      postId: published ? outcome.postId : null,
      postUrl: published ? outcome.postUrl : null,
      contentType: job.contentType,
      caption: buildFinalCaption(job.caption, job.hashtags),
      status: published ? 'published' : 'failed',
      errorMessage: published ? note || null : outcome.message,
      source,
      jobItemId: item.id
    }
  }).catch((e) => console.error('[publishing] could not write history', e))
  await logAudit({
    accountId: job.accountId,
    level: published ? 'info' : 'error',
    action: `publishing.${job.contentType}_${published ? 'published' : 'failed'}`,
    message: published ? `Published ${job.contentType} to ${item.page.pageName}` : outcome.message,
    metadata: { jobId: job.id, itemId: item.id, pageId: item.pageId, postId: published ? outcome.postId : null }
  }).catch(() => undefined)
}

/** Recomputes the job from its Pages and explains any problem in words. */
async function settleJob(jobId: string) {
  const db = getDb()
  const job = await refreshJobStatus(jobId)
  const failed = job.items.filter((i) => i.status === 'Failed')
  const unverified = job.items.filter((i) => i.status === 'Needs Verification')
  const problems: string[] = []
  if (failed.length) problems.push(`${failed.length} of ${job.items.length} Page(s) failed. ${failed[0].page?.pageName || 'Page'}: ${failed[0].errorMessage || 'Unknown error'}`)
  if (unverified.length) problems.push(`${unverified.length} Page(s) need checking on Facebook.`)
  await db.publishJob.update({ where: { id: jobId }, data: { lastError: problems.join(' ') || null, lockedAt: null } })
  return getPublishJob(jobId)
}

async function runPublish(jobId: string, options?: PublishOptions) {
  const db = getDb()
  const before = await getPublishJob(jobId)
  const check = canPublishNow(before, options)
  if (!check.ok) throw err(check.reason || 'Job cannot be published.')
  try {
    ensureAccountPublishReady(await getAccountOrThrow(before.accountId))
  } catch (e) {
    // Nothing was sent. Leaving the job "Ready" would block the next try as a duplicate.
    if (before.status === 'Ready') {
      const message = safeErrorMessage(e)
      await db.publishJobItem.updateMany({ where: { jobId, status: 'Ready' }, data: { status: 'Failed', errorMessage: message } })
      await db.publishJob.updateMany({ where: { id: jobId, status: 'Ready' }, data: { status: 'Failed', lastError: message, completedAt: new Date() } })
    }
    throw e
  }

  // One conditional update decides who publishes.
  const claimed = await db.publishJob.updateMany({
    where: { id: jobId, status: { in: options?.scheduled ? ['Scheduled'] : ['Draft', 'Ready', 'Failed', 'Scheduled', 'Needs Verification'] } },
    data: { status: 'Uploading', lockedAt: new Date(), publishAttemptedAt: new Date(), completedAt: null, lastError: null, lastSchedulerError: null, ...(options?.scheduled ? { scheduleAttemptCount: { increment: 1 } } : {}) }
  })
  if (claimed.count !== 1) {
    const now = await getPublishJob(jobId)
    throw err(now.status === 'Uploading' ? ALREADY_PUBLISHING : `Job cannot be published from status ${now.status}.`)
  }

  try {
    await db.publishJobItem.updateMany({ where: { jobId, status: 'Failed' }, data: { status: 'Ready', retryCount: { increment: 1 }, errorMessage: null, errorCode: null } })
    await db.publishJobItem.updateMany({ where: { jobId, status: { in: ['Draft', 'Scheduled'] } }, data: { status: 'Ready', errorMessage: null, errorCode: null } })
    const job = await getJobWithTokens(jobId)
    const source: PublishSource = options?.source || (options?.scheduled ? 'scheduled' : 'manual')
    for (const item of job.items.filter((i) => i.status === 'Ready')) {
      // On quit, untouched Pages stay "Ready"; startup recovery puts them back in the queue.
      if (draining) return getPublishJob(jobId)
      await db.publishJobItem.update({ where: { id: item.id }, data: { status: 'Uploading', lastAttemptAt: new Date(), platformPostId: null } })
      await recordOutcome(job, item, await sendItem(job, item), source)
    }
  } catch (e) {
    const message = safeErrorMessage(e)
    await db.publishJobItem.updateMany({ where: { jobId, status: 'Uploading' }, data: { status: 'Needs Verification', errorMessage: `SuperReel could not save the result (${message}). Check the Page before you retry.` } })
    await db.publishJobItem.updateMany({ where: { jobId, status: 'Ready' }, data: { status: 'Failed', errorMessage: message } })
    await settleJob(jobId)
    throw e
  }
  return settleJob(jobId)
}

export async function publishJobNow(jobId: string, options?: PublishOptions) {
  if (draining) throw err('SuperReel is closing. Reopen it to publish.', 409)
  if (activeJobs.has(jobId)) throw err(ALREADY_PUBLISHING)
  activeJobs.add(jobId)
  try {
    return await runPublish(jobId, options)
  } finally {
    activeJobs.delete(jobId)
  }
}

export async function retryPublishJob(jobId: string) {
  const job = await getPublishJob(jobId)
  if (job.contentType === 'story') throw err(getStoryPublishingCapability().reason)
  if (!job.items.some((i) => i.status === 'Failed')) throw err('No failed Page items to retry.')
  return publishJobNow(jobId)
}

export async function cancelPublishJob(jobId: string) {
  const db = getDb()
  const job = await getPublishJob(jobId)
  if (job.status === 'Published') throw err('This post is already published.')
  const cancelled = activeJobs.has(jobId)
    ? { count: 0 }
    : await db.publishJob.updateMany({ where: { id: jobId, status: { notIn: ['Uploading', 'Published'] } }, data: { status: 'Cancelled', completedAt: new Date(), lockedAt: null, lastSchedulerError: null } })
  if (cancelled.count !== 1) throw err('Cannot cancel while uploading.')
  await db.publishJobItem.updateMany({ where: { jobId, status: { in: ['Draft', 'Ready', 'Failed', 'Requires Manual Action', 'Scheduled', 'Needs Verification'] } }, data: { status: 'Cancelled' } })
  await logAudit({ accountId: job.accountId, action: 'publishing.job_cancelled', message: `Cancelled publishing job ${jobId}` })
  return getPublishJob(jobId)
}

/** The user looked at the Page and tells us what really happened. */
export async function resolveUnverifiedItem(jobId: string, itemId: string, wasPublished: boolean) {
  const job = await getJobWithTokens(jobId)
  const item = job.items.find((i) => i.id === itemId)
  if (!item) throw err('Page result not found.', 404)
  if (item.status !== 'Needs Verification' || activeJobs.has(jobId)) throw err('This Page result does not need checking.')
  await recordOutcome(job, item, wasPublished
    ? { status: 'Published', postId: item.platformPostId, postUrl: item.platformPostId ? `https://www.facebook.com/${item.platformPostId}` : null }
    : { status: 'Failed', message: 'You confirmed this post is not on the Page. It is safe to retry.', code: null },
  'manual', 'Confirmed by the user after checking the Page.')
  return settleJob(jobId)
}

/** Reels that Meta accepted but was still processing: ask again until the result is known. */
export async function checkProcessingReels(): Promise<number> {
  const db = getDb()
  const items = await db.publishJobItem.findMany({
    where: {
      status: 'Needs Verification',
      platformPostId: { not: null },
      lastAttemptAt: { gte: new Date(Date.now() - 24 * 60 * 60_000) },
      job: { contentType: 'reel' }
    },
    orderBy: { updatedAt: 'asc' },
    take: 5,
    select: { id: true, jobId: true }
  })
  let resolved = 0
  for (const { id, jobId } of items) {
    if (activeJobs.has(jobId)) continue
    const job = await getJobWithTokens(jobId)
    const item = job.items.find((i) => i.id === id)
    if (!item?.platformPostId || !item.page.encryptedPageToken) continue
    const token = decryptSecret(item.page.encryptedPageToken)
    if (!token) continue
    const reel = await getReelState(item.platformPostId, token).catch((): ReelState => ({ state: 'processing' }))
    if (reel.state === 'processing') continue
    const source: PublishSource = job.createdBy === 'automation' ? 'automation' : job.scheduledAt ? 'scheduled' : 'manual'
    await recordOutcome(job, item, reel.state === 'published'
      ? { status: 'Published', postId: item.platformPostId, postUrl: `https://www.facebook.com/${item.platformPostId}` }
      : { status: 'Failed', message: reel.message || 'Facebook could not process this Reel.', code: 'reel_processing_failed' }, source)
    await settleJob(jobId)
    resolved++
  }
  return resolved
}

/**
 * Jobs left "Uploading" by a crash or forced quit. A Page that was mid-upload may
 * already have the post, so it is never re-sent automatically. Pages that were
 * not started are safe to continue.
 */
export async function recoverInterruptedJobs(): Promise<number> {
  const db = getDb()
  const stuck = await db.publishJob.findMany({
    where: { status: 'Uploading', id: { notIn: activePublishJobIds() } },
    select: { id: true, accountId: true, scheduledAt: true }
  })
  for (const job of stuck) {
    if (activeJobs.has(job.id)) continue // Started while we were looking.
    await db.publishJobItem.updateMany({
      where: { jobId: job.id, status: 'Uploading' },
      data: { status: 'Needs Verification', errorMessage: 'SuperReel closed while sending this post. Check the Page before you retry, because it may already be live.' }
    })
    await db.publishJobItem.updateMany({
      where: { jobId: job.id, status: { in: ['Ready', 'Draft', 'Scheduled'] } },
      data: job.scheduledAt
        ? { status: 'Scheduled', errorMessage: null }
        : { status: 'Failed', errorMessage: 'SuperReel closed before this Page was sent. It is safe to retry.' }
    })
    await db.publishJob.update({ where: { id: job.id }, data: { lastSchedulerError: 'Recovered after SuperReel closed during publishing.' } })
    await settleJob(job.id)
    await logAudit({ accountId: job.accountId, level: 'warn', action: 'publishing.recovered', message: `Recovered interrupted job ${job.id}`, metadata: { jobId: job.id } }).catch(() => undefined)
  }
  return stuck.length
}

export async function markManualStoryComplete(jobId: string, note?: string) {
  const db = getDb()
  const job = await getPublishJob(jobId)
  if (job.contentType !== 'story') throw err('Only Story jobs can be marked as manually completed.')
  const msg = note?.trim() || 'Marked as manually completed by user. SuperReel did not publish this Story via Meta API.'
  await db.publishJobItem.updateMany({ where: { jobId }, data: { status: 'Manual Completed', publishedAt: new Date(), errorMessage: null, postUrl: null, platformPostId: null } })
  for (const item of job.items) {
    await db.publishingHistory.create({ data: { pageId: item.pageId, mediaId: job.media[0]?.media?.id || null, contentType: 'story', caption: job.caption || '', status: 'manual_completed', errorMessage: msg, source: 'manual', jobItemId: item.id } })
  }
  await db.publishJob.update({ where: { id: jobId }, data: { status: 'Manual Completed', completedAt: new Date(), lastError: null } })
  await logAudit({ accountId: job.accountId, action: 'publishing.story_manual_complete', message: msg, metadata: { jobId } })
  return getPublishJob(jobId)
}

export async function getPublishingCapabilities() {
  return {
    reels: {
      supported: true,
      endpoint: 'POST /{page-id}/video_reels (upload_phase=start/upload/finish)',
      notes: [
        'Uses official Facebook Graph/Page video_reels flow.',
        'Requires connected account, Page access token, and pages_manage_posts permission.',
        'Video must be available on disk; Meta validates format/duration/aspect ratio.'
      ]
    },
    pictures: {
      supported: true,
      endpoint: 'POST /{page-id}/photos and POST /{page-id}/feed (attached_media)',
      notes: [
        'Single image uses /photos. Multiple images upload as unpublished photos then attach to one feed post.',
        'Requires Page access token and pages_manage_posts/pages_read_engagement as applicable.'
      ]
    },
    stories: getStoryPublishingCapability()
  }
}

export async function listPublishingHistory(filters?: { status?: string; contentType?: string; accountId?: string; pageId?: string; q?: string; from?: string; to?: string }) {
  const db = getDb()
  const where: any = {}
  if (filters?.status && filters.status !== 'all') where.status = filters.status
  if (filters?.contentType && filters.contentType !== 'all') where.contentType = filters.contentType
  if (filters?.pageId && filters.pageId !== 'all') where.pageId = filters.pageId
  if (filters?.accountId && filters.accountId !== 'all') where.page = { accountId: filters.accountId }
  if (filters?.from || filters?.to) {
    where.publishedAt = {}
    if (filters.from) where.publishedAt.gte = startOfFilterDay(filters.from)
    if (filters.to) where.publishedAt.lte = endOfFilterDay(filters.to)
  }
  if (filters?.q) {
    const q = filters.q
    where.OR = [
      { caption: { contains: q } },
      { postId: { contains: q } },
      { errorMessage: { contains: q } },
      { page: { pageName: { contains: q } } },
      { page: { account: { accountName: { contains: q } } } }
    ]
  }
  return db.publishingHistory.findMany({
    where,
    orderBy: { publishedAt: 'desc' },
    include: {
      page: { select: { id: true, pageId: true, pageName: true, accountId: true, profilePictureUrl: true, connectionStatus: true, account: { select: { id: true, accountName: true } } } },
      media: { select: { id: true, filename: true, mediaType: true } },
      jobItem: { select: { id: true, jobId: true, status: true } }
    },
    take: 300
  })
}
