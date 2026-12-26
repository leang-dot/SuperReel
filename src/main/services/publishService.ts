import fs from 'fs'
import crypto from 'crypto'
import { getDb } from '../db'
import { logAudit } from './auditService'
import { decryptSecret } from './cryptoService'
import {
  getStoryPublishingCapability,
  MetaApiError,
  publishMultiPhotoFeed,
  publishPhotoToPage,
  publishReelToPage
} from './metaService'

export type PublishContentType = 'reel' | 'picture' | 'story'
export type PublishStatus = 'Draft' | 'Ready' | 'Uploading' | 'Published' | 'Failed' | 'Cancelled' | 'Requires Manual Action' | 'Manual Completed' | 'Scheduled'

const PUBLISH_STATUSES: PublishStatus[] = ['Draft', 'Ready', 'Uploading', 'Published', 'Failed', 'Cancelled', 'Requires Manual Action', 'Manual Completed', 'Scheduled']
export const DEFAULT_SCHEDULE_TIMEZONE = process.env.DEFAULT_TIMEZONE || 'Asia/Phnom_Penh'

function err(message: string, status = 400): Error & { status: number } {
  const e = new Error(message) as Error & { status: number }
  e.status = status
  return e
}

function normalizeCaption(caption?: string | null, hashtags?: string | null): string {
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

function computeDedupeKey(input: { accountId: string; contentType: string; pageIds: string[]; mediaIds: string[]; caption: string; scheduledAt?: string }) {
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

function assertStatus(value: string): asserts value is PublishStatus {
  if (!PUBLISH_STATUSES.includes(value as PublishStatus)) throw err(`Invalid status: ${value}`)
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
      page: { select: { id: true, pageId: true, pageName: true, profilePictureUrl: true, accountId: true, connectionStatus: true, encryptedPageToken: true } },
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
    if (filters.from) where.createdAt.gte = new Date(filters.from)
    if (filters.to) { const d = new Date(filters.to); d.setHours(23, 59, 59, 999); where.createdAt.lte = d }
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

  const caption = normalizeCaption(input.caption, input.hashtags)
  const hashtags = normalizeHashtags(input.hashtags)
  const timezone = (input.timezone || DEFAULT_SCHEDULE_TIMEZONE || 'Asia/Phnom_Penh').trim() || 'Asia/Phnom_Penh'
  try { new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date()) } catch { throw err('Invalid timezone.') }
  const scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : null
  if (scheduledAt && Number.isNaN(scheduledAt.getTime())) throw err('Invalid scheduled time.')
  if (scheduledAt && scheduledAt.getTime() < Date.now() - 60_000) throw err('Scheduled time must be in the future.')

  const dedupeKey = computeDedupeKey({ accountId: account.id, contentType, pageIds: pages.map((p) => p.id), mediaIds: media.map((m) => m.id), caption, scheduledAt: scheduledAt?.toISOString() || '' })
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
  if (status === 'Published' || status === 'Failed' || status === 'Cancelled' || status === 'Requires Manual Action' || status === 'Manual Completed') {
    patch.completedAt = new Date()
  }
  if (status === 'Uploading') patch.publishAttemptedAt = new Date()
  await db.publishJob.update({ where: { id: jobId }, data: patch })
  return getPublishJob(jobId)
}

function canPublishNow(job: any, options?: { scheduled?: boolean }): { ok: boolean; reason?: string } {
  if (job.contentType === 'story') return { ok: false, reason: getStoryPublishingCapability().reason }
  if (job.scheduledAt && new Date(job.scheduledAt).getTime() > Date.now() && !options?.scheduled) {
    return { ok: false, reason: 'This job is scheduled for the future. Wait until the scheduled time or edit the schedule.' }
  }
  if (options?.scheduled && job.status !== 'Scheduled' && job.status !== 'Uploading') {
    // scheduler claims job first (Uploading) or may run from Scheduled
  }
  const allowed = ['Draft', 'Ready', 'Failed', 'Requires Manual Action', 'Scheduled', 'Uploading']
  if (!allowed.includes(job.status) && !job.items.some((i: any) => ['Ready', 'Failed', 'Draft', 'Scheduled'].includes(i.status))) {
    return { ok: false, reason: `Job cannot be published from status ${job.status}.` }
  }
  return { ok: true }
}

async function markItem(jobId: string, itemId: string, data: any) {
  const db = getDb()
  await db.publishJobItem.update({ where: { id: itemId }, data })
  return refreshJobStatus(jobId)
}

function historySource(options?: { scheduled?: boolean; source?: 'manual' | 'scheduled' | 'automation' }) {
  return options?.source || (options?.scheduled ? 'scheduled' : 'manual')
}

async function publishPictureJob(job: any, account: any, options?: { scheduled?: boolean; source?: 'manual' | 'scheduled' | 'automation' }) {
  const db = getDb()
  const media = job.media.map((m: any) => m.media)
  const caption = job.caption || ''
  const publishableItems = job.items.filter((i: any) => ['Ready', 'Draft', 'Failed'].includes(i.status))
  for (const item of publishableItems) {
    await db.publishJobItem.update({ where: { id: item.id }, data: { status: 'Uploading', lastAttemptAt: new Date(), errorMessage: null, errorCode: null } })
    await db.publishJob.update({ where: { id: job.id }, data: { status: 'Uploading', publishAttemptedAt: new Date(), lastError: null } })

    const page = item.page
    if (!page.encryptedPageToken) {
      const msg = 'Page access token is missing. Re-sync the account Pages before publishing.'
      await db.publishJobItem.update({ where: { id: item.id }, data: { status: 'Failed', errorMessage: msg, retryCount: { increment: item.status === 'Failed' ? 1 : 0 } } })
      await db.publishingHistory.create({ data: { pageId: page.id, mediaId: media[0]?.id || null, contentType: 'picture', caption, status: 'failed', errorMessage: msg, source: historySource(options), jobItemId: item.id } })
      continue
    }

    try {
      const pageToken = decryptSecret(page.encryptedPageToken)
      if (!pageToken) throw err('Stored Page token could not be decrypted. Re-sync Pages.')
      let postId: string | undefined
      if (media.length === 1) {
        const result = await publishPhotoToPage({ pageId: page.pageId, pageToken, filePath: media[0].filePath, caption, published: true })
        postId = result.post_id || result.id
      } else {
        // Multi-photo: upload unpublished photos then attach to feed.
        const attachedIds: string[] = []
        for (const photo of media) {
          const uploaded = await publishPhotoToPage({ pageId: page.pageId, pageToken, filePath: photo.filePath, published: false })
          if (!uploaded.id) throw new MetaApiError('Meta did not return a photo ID for an uploaded image.')
          attachedIds.push(uploaded.id)
        }
        const feed = await publishMultiPhotoFeed({ pageId: page.pageId, pageToken, attachedMediaIds: attachedIds, caption })
        postId = feed.id
      }

      const postUrl = postId ? `https://www.facebook.com/${postId}` : null
      await db.publishJobItem.update({ where: { id: item.id }, data: { status: 'Published', platformPostId: postId || null, postUrl, publishedAt: new Date(), errorMessage: null, errorCode: null } })
      await db.publishingHistory.create({ data: { pageId: page.id, mediaId: media[0]?.id || null, postId: postId || null, postUrl, contentType: 'picture', caption, status: 'published', source: historySource(options), jobItemId: item.id } })
      await logAudit({ accountId: account.id, action: 'publishing.picture_published', message: `Published picture post to ${page.pageName}`, metadata: { jobId: job.id, itemId: item.id, pageId: page.id, postId } })
    } catch (e) {
      const msg = safeErrorMessage(e)
      const code = metaErrorCode(e)
      await db.publishJobItem.update({ where: { id: item.id }, data: { status: 'Failed', errorMessage: msg, errorCode: code, retryCount: { increment: item.status === 'Failed' ? 1 : 0 } } })
      await db.publishingHistory.create({ data: { pageId: page.id, mediaId: media[0]?.id || null, contentType: 'picture', caption, status: 'failed', errorMessage: msg, source: historySource(options), jobItemId: item.id } })
      await logAudit({ accountId: account.id, level: 'error', action: 'publishing.picture_failed', message: msg, metadata: { jobId: job.id, itemId: item.id, pageId: page.id, code } })
    }
  }
}

async function publishReelJob(job: any, account: any, options?: { scheduled?: boolean; source?: 'manual' | 'scheduled' | 'automation' }) {
  const db = getDb()
  const media = job.media.map((m: any) => m.media)[0]
  const caption = job.caption || ''
  const publishableItems = job.items.filter((i: any) => ['Ready', 'Draft', 'Failed'].includes(i.status))
  for (const item of publishableItems) {
    await db.publishJobItem.update({ where: { id: item.id }, data: { status: 'Uploading', lastAttemptAt: new Date(), errorMessage: null, errorCode: null } })
    await db.publishJob.update({ where: { id: job.id }, data: { status: 'Uploading', publishAttemptedAt: new Date(), lastError: null } })
    const page = item.page
    if (!page.encryptedPageToken) {
      const msg = 'Page access token is missing. Re-sync the account Pages before publishing.'
      await db.publishJobItem.update({ where: { id: item.id }, data: { status: 'Failed', errorMessage: msg } })
      await db.publishingHistory.create({ data: { pageId: page.id, mediaId: media?.id || null, contentType: 'reel', caption, status: 'failed', errorMessage: msg, source: historySource(options), jobItemId: item.id } })
      continue
    }
    try {
      const pageToken = decryptSecret(page.encryptedPageToken)
      if (!pageToken) throw err('Stored Page token could not be decrypted. Re-sync Pages.')
      const result = await publishReelToPage({ pageId: page.pageId, pageToken, filePath: media.filePath, fileSize: fs.statSync(media.filePath).size, description: caption, videoState: 'PUBLISHED' })
      const postUrl = `https://www.facebook.com/${result.videoId}`
      await db.publishJobItem.update({ where: { id: item.id }, data: { status: 'Published', platformPostId: result.videoId, postUrl, publishedAt: new Date(), errorMessage: null, errorCode: null } })
      await db.publishingHistory.create({ data: { pageId: page.id, mediaId: media?.id || null, postId: result.videoId, postUrl, contentType: 'reel', caption, status: 'published', source: historySource(options), jobItemId: item.id } })
      await logAudit({ accountId: account.id, action: 'publishing.reel_published', message: `Published Reel to ${page.pageName}`, metadata: { jobId: job.id, itemId: item.id, pageId: page.id, videoId: result.videoId } })
    } catch (e) {
      const msg = safeErrorMessage(e)
      const code = metaErrorCode(e)
      await db.publishJobItem.update({ where: { id: item.id }, data: { status: 'Failed', errorMessage: msg, errorCode: code, retryCount: { increment: item.status === 'Failed' ? 1 : 0 } } })
      await db.publishingHistory.create({ data: { pageId: page.id, mediaId: media?.id || null, contentType: 'reel', caption, status: 'failed', errorMessage: msg, source: historySource(options), jobItemId: item.id } })
      await logAudit({ accountId: account.id, level: 'error', action: 'publishing.reel_failed', message: msg, metadata: { jobId: job.id, itemId: item.id, pageId: page.id, code } })
    }
  }
}

export async function publishJobNow(jobId: string, options?: { scheduled?: boolean; confirm?: boolean; source?: 'manual' | 'scheduled' | 'automation' }) {
  const db = getDb()
  const job = await getPublishJob(jobId)
  const account = await getAccountOrThrow(job.accountId)
  ensureAccountPublishReady(account)
  const check = canPublishNow(job, options)
  if (!check.ok) throw err(check.reason || 'Job cannot be published.')

  // prevent duplicate publish when already uploading (scheduler may pre-claim)
  const fresh = await db.publishJob.findUnique({ where: { id: jobId }, select: { status: true, lockedAt: true } })
  if (fresh?.status === 'Uploading' && !options?.scheduled) {
    throw err('This job is already uploading/publishing. Wait for it to finish.')
  }

  // Mark target items ready before publishing (draft/failed/scheduled can be published when due)
  await db.publishJobItem.updateMany({ where: { jobId, status: { in: ['Draft', 'Failed', 'Ready', 'Scheduled'] } }, data: { status: 'Ready', errorMessage: null, errorCode: null } })
  await db.publishJob.update({ where: { id: jobId }, data: { status: options?.scheduled ? 'Uploading' : 'Ready', lastError: null, publishAttemptedAt: new Date(), lockedAt: options?.scheduled ? (fresh?.lockedAt || new Date()) : null } })

  const prepared = await getPublishJob(jobId)
  if (prepared.contentType === 'reel') await publishReelJob(prepared, account, options)
  else if (prepared.contentType === 'picture') await publishPictureJob(prepared, account, options)
  else throw err(getStoryPublishingCapability().reason)

  const finalJob = await refreshJobStatus(jobId)
  const failedItems = finalJob.items.filter((i: any) => i.status === 'Failed')
  await db.publishJob.update({
    where: { id: jobId },
    data: { lastError: failedItems.length ? `${failedItems.length} Page(s) failed. See item details.` : null, lockedAt: null }
  })
  return getPublishJob(jobId)
}

export async function retryPublishJob(jobId: string) {
  const db = getDb()
  const job = await getPublishJob(jobId)
  if (job.contentType === 'story') throw err(getStoryPublishingCapability().reason)
  const failed = job.items.filter((i: any) => i.status === 'Failed')
  if (failed.length === 0) throw err('No failed Page items to retry.')
  await db.publishJobItem.updateMany({ where: { jobId, status: 'Failed' }, data: { status: 'Ready', errorMessage: null, errorCode: null } })
  await db.publishJob.update({ where: { id: jobId }, data: { status: 'Ready', lastError: null, completedAt: null } })
  return publishJobNow(jobId)
}

export async function cancelPublishJob(jobId: string) {
  const db = getDb()
  const job = await getPublishJob(jobId)
  if (job.status === 'Uploading') throw err('Cannot cancel while uploading.')
  await db.publishJobItem.updateMany({ where: { jobId, status: { in: ['Draft', 'Ready', 'Failed', 'Requires Manual Action', 'Scheduled'] } }, data: { status: 'Cancelled' } })
  await db.publishJob.update({ where: { id: jobId }, data: { status: 'Cancelled', completedAt: new Date(), lockedAt: null, lastSchedulerError: null } })
  await db.scheduledPost.updateMany({ where: { pageId: { in: job.items.map((i:any)=>i.pageId) }, scheduledAt: job.scheduledAt || undefined, status: { in: ['pending','waiting_for_user_action','processing'] } }, data: { status: 'cancelled' } }).catch(()=>{})
  await logAudit({ accountId: job.accountId, action: 'publishing.job_cancelled', message: `Cancelled publishing job ${jobId}` })
  return getPublishJob(jobId)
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
    if (filters.from) where.publishedAt.gte = new Date(filters.from)
    if (filters.to) { const d = new Date(filters.to); d.setHours(23, 59, 59, 999); where.publishedAt.lte = d }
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
      page: { include: { account: { select: { id: true, accountName: true } } } },
      media: { select: { id: true, filename: true, mediaType: true } },
      jobItem: { select: { id: true, jobId: true, status: true } }
    },
    take: 300
  })
}
