import fs from 'fs'
import crypto from 'crypto'
import { getDb } from '../db'
import { logAudit } from './auditService'
import { DEFAULT_SCHEDULE_TIMEZONE } from './publishService'
import { createNotification, deleteNotificationsForTask } from './notificationService'
import { afterRun, nextRunAfter } from './automationSchedule'
import { endOfFilterDay, parseZonedTime, startOfFilterDay } from './dateTime'

const OPEN_RUN = ['pending', 'running', 'pending_approval', 'approved']

export const AUTOMATION_STATUSES = ['active', 'paused', 'pending_approval', 'completed', 'failed', 'stopped'] as const
export const AUTOMATION_CONTENT_TYPES = ['reel', 'picture', 'story'] as const
export const AUTOMATION_SCHEDULE_TYPES = ['one_time', 'recurring'] as const
export const AUTOMATION_RECURRENCES = ['daily', 'weekly', 'custom'] as const

function err(message: string, status = 400): Error & { status: number } {
  const e = new Error(message) as Error & { status: number }
  e.status = status
  return e
}

function asString(value: unknown): string {
  return value === undefined || value === null ? '' : String(value).trim()
}

function asOptionalString(value: unknown): string | null {
  const s = asString(value)
  return s ? s : null
}

function asInteger(value: unknown, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback
  const n = Number(value)
  if (!Number.isFinite(n) || !Number.isInteger(n)) throw err('Expected a whole number.')
  return n
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback
  if (typeof value === 'boolean') return value
  if (value === 'true' || value === 1 || value === '1') return true
  if (value === 'false' || value === 0 || value === '0') return false
  throw err('Expected a boolean value.')
}

function normalizeTimezone(tz?: string | null): string {
  const value = asString(tz) || DEFAULT_SCHEDULE_TIMEZONE
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date())
    return value
  } catch {
    throw err(`Invalid timezone: ${value}`)
  }
}

function parseAutomationTime(value: unknown, timezone?: string | null): Date | null {
  if (value === undefined || value === null || value === '') return null
  const tz = normalizeTimezone(timezone)
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw err('Invalid date/time.')
    return value
  }
  const date = parseZonedTime(String(value).trim(), tz)
  if (Number.isNaN(date.getTime())) throw err('Invalid date/time.')
  return date
}

function validateMediaFiles(contentType: string, media: any[]) {
  if (contentType === 'reel') {
    if (media.length !== 1) throw err('Reels require exactly one video.')
    if (media[0].mediaType !== 'video') throw err('Reels require a video file.')
    if (!fs.existsSync(media[0].filePath)) throw err(`Selected video is missing from disk: ${media[0].filename}`)
    if (fs.statSync(media[0].filePath).size <= 0) throw err(`Selected video is empty: ${media[0].filename}`)
  } else if (contentType === 'picture') {
    if (media.length < 1) throw err('Picture posts require at least one image.')
    if (media.length > 10) throw err('Picture posts support at most 10 images.')
    for (const m of media) {
      if (m.mediaType !== 'image') throw err('Picture posts only support images.')
      if (!fs.existsSync(m.filePath)) throw err(`Selected image is missing from disk: ${m.filename}`)
      if (fs.statSync(m.filePath).size <= 0) throw err(`Selected image is empty: ${m.filename}`)
    }
  } else if (contentType === 'story') {
    if (media.length !== 1) throw err('Stories require one image or video.')
    if (!['image', 'video'].includes(media[0].mediaType)) throw err('Stories support image or video media only.')
    if (!fs.existsSync(media[0].filePath)) throw err(`Selected media is missing from disk: ${media[0].filename}`)
  } else {
    throw err('Invalid content type.')
  }
}

function pick<T>(input: any, key: string, existing: any, fallback: T): T {
  if (input && Object.prototype.hasOwnProperty.call(input, key)) return input[key] as T
  if (existing && existing[key] !== undefined && existing[key] !== null) return existing[key] as T
  return fallback
}

function configHash(cfg: any): string {
  return crypto.createHash('sha256').update(JSON.stringify({
    name: cfg.name,
    accountId: cfg.accountId,
    contentType: cfg.contentType,
    pageIds: [...cfg.pageIds].sort(),
    mediaSelection: cfg.mediaSelection,
    mediaFolderId: cfg.mediaFolderId || null,
    mediaIds: cfg.mediaIds ? [...JSON.parse(cfg.mediaIds)].sort() : [],
    caption: cfg.caption || '',
    hashtags: cfg.hashtags || '',
    scheduleType: cfg.scheduleType,
    recurrence: cfg.recurrence || null,
    intervalMinutes: cfg.intervalMinutes || null,
    timezone: cfg.timezone,
    scheduledAt: cfg.scheduledAt ? new Date(cfg.scheduledAt).toISOString() : null,
    startAt: cfg.startAt ? new Date(cfg.startAt).toISOString() : null,
    endAt: cfg.endAt ? new Date(cfg.endAt).toISOString() : null,
    maxExecutions: cfg.maxExecutions || null,
    retryCount: cfg.retryCount,
    retryDelayMinutes: cfg.retryDelayMinutes,
    requiresApproval: cfg.requiresApproval
  })).digest('hex')
}

function sameMinute(a: Date | null, b: Date | null | undefined): boolean {
  if (!a || !b) return !a && !b
  return Math.floor(a.getTime() / 60_000) === Math.floor(b.getTime() / 60_000)
}

async function normalizeConfig(input: any, existing?: any, options?: { allowPastSchedule?: boolean }) {
  const db = getDb()
  const name = asString(pick(input, 'name', existing, ''))
  if (!name) throw err('Task name is required.')
  if (name.length > 120) throw err('Task name must be 120 characters or fewer.')

  const description = asOptionalString(pick(input, 'description', existing, ''))
  const legacyType = asString(existing?.taskType || '').replace(/^publish_/, '')
  const rawContentType = asString(pick(input, 'contentType', existing, legacyType || 'picture'))
  const contentTypeMap: Record<string, string> = { reel: 'reel', picture: 'picture', story: 'story', publish_reel: 'reel', publish_picture: 'picture', publish_story: 'story' }
  const contentType = contentTypeMap[rawContentType]
  if (!contentType) throw err('Invalid publishing type. Choose Reel, Picture, or Story.')

  const accountId = asString(pick(input, 'accountId', existing, ''))
  if (!accountId) throw err('Connected Facebook account is required.')
  const account = await db.facebookAccount.findUnique({ where: { id: accountId }, select: { id: true, accountName: true } })
  if (!account) throw err('Account not found.', 404)

  let pageIds: string[] = []
  if (input && Object.prototype.hasOwnProperty.call(input, 'pageIds') && Array.isArray(input.pageIds)) {
    pageIds = input.pageIds.map((v: any) => asString(v)).filter(Boolean)
  } else if (existing?.pages?.length) {
    pageIds = existing.pages.map((p: any) => asString(p.pageId))
  } else if (existing?.targetPageId) {
    pageIds = [asString(existing.targetPageId)]
  }
  pageIds = [...new Set(pageIds)]
  if (pageIds.length === 0) throw err('Select at least one authorized Page.')
  const pages = await db.facebookPage.findMany({ where: { id: { in: pageIds }, accountId }, select: { id: true, pageName: true, pageId: true } })
  if (pages.length !== pageIds.length) throw err('One or more selected Pages are invalid for the selected account.')

  const mediaSelection = asString(pick(input, 'mediaSelection', existing, 'manual')) || 'manual'
  if (!['manual', 'folder'].includes(mediaSelection)) throw err('Invalid media selection mode.')
  const timezone = normalizeTimezone(pick(input, 'timezone', existing, DEFAULT_SCHEDULE_TIMEZONE))

  let mediaFolderId: string | null = null
  let mediaIds: string | null = null
  let selectedMedia: any[] = []
  if (mediaSelection === 'folder') {
    mediaFolderId = asString(pick(input, 'mediaFolderId', existing, '')) || null
    if (!mediaFolderId) throw err('Select a media folder.')
    const folder = await db.mediaFolder.findUnique({ where: { id: mediaFolderId }, select: { id: true, folderName: true } })
    if (!folder) throw err('Media folder not found.', 404)
    selectedMedia = await db.mediaFile.findMany({ where: { folderId: mediaFolderId } })
    const wantedType = contentType === 'reel' ? 'video' : 'image'
    if (contentType !== 'story') selectedMedia = selectedMedia.filter((m) => m.mediaType === wantedType)
    if (selectedMedia.length === 0) throw err('The selected media folder has no eligible files for this publishing type.')
  } else {
    const rawIds: any[] = input && Object.prototype.hasOwnProperty.call(input, 'mediaIds') && Array.isArray(input.mediaIds)
      ? input.mediaIds
      : (existing?.mediaIds ? (() => { try { return JSON.parse(existing.mediaIds) as any[] } catch { return [] as any[] } })() : [])
    const uniqueIds: string[] = Array.from(new Set(rawIds.map((v: any) => asString(v)).filter(Boolean) as string[]))
    if (uniqueIds.length === 0) throw err('Select at least one media item.')
    selectedMedia = await db.mediaFile.findMany({ where: { id: { in: uniqueIds } } })
    if (selectedMedia.length !== uniqueIds.length) throw err('One or more selected media items were not found.')
    const byId = new Map(selectedMedia.map((m: any) => [m.id, m]))
    selectedMedia = uniqueIds.map((id) => byId.get(id)!)
    mediaIds = JSON.stringify(uniqueIds)
  }
  validateMediaFiles(contentType, selectedMedia)

  const scheduleType = asString(pick(input, 'scheduleType', existing, 'one_time')) || 'one_time'
  if (!['one_time', 'recurring'].includes(scheduleType)) throw err('Invalid schedule type.')
  const recurrence = scheduleType === 'recurring'
    ? (asString(pick(input, 'recurrence', existing, 'daily')) || 'daily')
    : null
  if (scheduleType === 'recurring' && !['daily', 'weekly', 'custom'].includes(recurrence || '')) throw err('Invalid recurrence.')
  const intervalMinutes = scheduleType === 'recurring' && recurrence === 'custom'
    ? asInteger(pick(input, 'intervalMinutes', existing, 60), 60)
    : null
  if (intervalMinutes !== null && (intervalMinutes < 1 || intervalMinutes > 10080)) throw err('Custom interval must be between 1 and 10080 minutes.')

  const scheduledAt = scheduleType === 'one_time'
    ? parseAutomationTime(pick(input, 'scheduledAt', existing, null), timezone)
    : null
  const startAt = scheduleType === 'recurring'
    ? parseAutomationTime(pick(input, 'startAt', existing, null), timezone)
    : null
  // The form always sends every field, so compare values. An unchanged past time is fine to save again.
  const scheduleChanged = !existing || scheduleType !== existing.scheduleType ||
    (scheduleType === 'one_time' ? !sameMinute(scheduledAt, existing.scheduledAt) : !sameMinute(startAt, existing.startAt)) ||
    (scheduleType === 'recurring' && (recurrence !== existing.recurrence || (intervalMinutes || null) !== (existing.intervalMinutes || null)))
  const checkPast = scheduleChanged && !options?.allowPastSchedule

  if (scheduleType === 'one_time' && !scheduledAt) throw err('A date and time are required for one-time tasks.')
  if (scheduledAt && checkPast && scheduledAt.getTime() < Date.now() - 30_000) throw err('Scheduled time must be in the future.')

  if (scheduleType === 'recurring' && !startAt) throw err('A start date and time are required for recurring tasks.')
  // Changing only how often a running task repeats keeps its original start time.
  if (startAt && checkPast && !sameMinute(startAt, existing?.startAt) && startAt.getTime() < Date.now() - 30_000) throw err('Start time must be in the future or now.')

  const endAt = parseAutomationTime(pick(input, 'endAt', existing, null), timezone)
  if (endAt && startAt && endAt.getTime() <= startAt.getTime()) throw err('End date must be after the start date.')

  const maxExecutionsRaw = pick(input, 'maxExecutions', existing, null)
  const maxExecutions = maxExecutionsRaw === null || maxExecutionsRaw === undefined || maxExecutionsRaw === ''
    ? null
    : asInteger(maxExecutionsRaw, 1)
  if (maxExecutions !== null && maxExecutions < 1) throw err('Maximum executions must be at least 1.')

  const retryCount = asInteger(pick(input, 'retryCount', existing, 0), 0)
  if (retryCount < 0 || retryCount > 10) throw err('Retry count must be between 0 and 10.')
  const retryDelayMinutes = asInteger(pick(input, 'retryDelayMinutes', existing, 5), 5)
  if (retryDelayMinutes < 1 || retryDelayMinutes > 1440) throw err('Retry delay must be between 1 and 1440 minutes.')

  const requiresApproval = asBoolean(pick(input, 'requiresApproval', existing, false), false)
  const enabled = asBoolean(pick(input, 'enabled', existing, true), true)
  const caption = asOptionalString(pick(input, 'caption', existing, ''))
  const hashtags = asOptionalString(pick(input, 'hashtags', existing, ''))
  const now = new Date()
  const nextRunAt = !scheduleChanged
    ? (existing.nextRunAt || null)
    : scheduleType === 'one_time'
      ? scheduledAt
      : existing && startAt! < now
        ? nextRunAfter({ scheduleType, recurrence, intervalMinutes, timezone, startAt }, now)
        : startAt

  const cfg: any = {
    name,
    description,
    contentType,
    taskType: `publish_${contentType}`,
    accountId,
    targetPageId: pageIds[0] || null,
    pageIds,
    mediaFolderId,
    mediaSelection,
    mediaIds,
    caption,
    hashtags,
    scheduleType,
    recurrence,
    intervalMinutes,
    timezone,
    scheduledAt,
    startAt,
    endAt,
    maxExecutions,
    retryCount,
    retryDelayMinutes,
    requiresApproval,
    enabled,
    nextRunAt,
    scheduleChanged,
    selectedMediaCount: selectedMedia.length
  }
  cfg.dedupeKey = configHash(cfg)
  return cfg
}

const taskInclude = {
  account: { select: { id: true, accountName: true, connectionStatus: true } },
  pages: {
    include: { page: { select: { id: true, pageId: true, pageName: true, connectionStatus: true } } },
    orderBy: { sortOrder: 'asc' as const }
  },
  executions: {
    orderBy: { createdAt: 'desc' as const },
    take: 20,
    include: {
      // What the user is asked to approve.
      publishJob: {
        select: {
          id: true, status: true, contentType: true, caption: true, hashtags: true,
          media: { orderBy: { sortOrder: 'asc' as const }, select: { media: { select: { id: true, filename: true, mediaType: true } } } },
          items: { select: { id: true, status: true, page: { select: { id: true, pageName: true } } } }
        }
      }
    }
  },
  notifications: { orderBy: { createdAt: 'desc' as const }, take: 10 },
  _count: { select: { executions: true, pages: true } }
} as const

export async function listAutomationTasks(filters?: { status?: string; contentType?: string; accountId?: string; pageId?: string; q?: string }) {
  const db = getDb()
  const where: any = {}
  if (filters?.status && filters.status !== 'all') where.status = filters.status
  if (filters?.contentType && filters.contentType !== 'all') where.contentType = filters.contentType
  if (filters?.accountId && filters.accountId !== 'all') where.accountId = filters.accountId
  if (filters?.pageId && filters.pageId !== 'all') where.pages = { some: { pageId: filters.pageId } }
  if (filters?.q) {
    const q = asString(filters.q)
    where.OR = [
      { name: { contains: q } },
      { description: { contains: q } },
      { lastError: { contains: q } },
      { account: { accountName: { contains: q } } },
      { pages: { some: { page: { pageName: { contains: q } } } } }
    ]
  }
  return db.automationTask.findMany({ where, orderBy: { createdAt: 'desc' }, include: taskInclude, take: 200 })
}

export async function getAutomationTask(id: string) {
  const db = getDb()
  const task = await db.automationTask.findUnique({ where: { id }, include: taskInclude })
  if (!task) throw err('Automation task not found.', 404)
  return task
}

export async function createAutomationTask(input: any) {
  const db = getDb()
  const cfg = await normalizeConfig(input)
  const status = cfg.enabled ? 'active' : 'paused'
  const task = await db.automationTask.create({
    data: {
      name: cfg.name,
      description: cfg.description,
      contentType: cfg.contentType,
      taskType: cfg.taskType,
      accountId: cfg.accountId,
      targetPageId: cfg.targetPageId,
      status,
      enabled: cfg.enabled,
      scheduleType: cfg.scheduleType,
      recurrence: cfg.recurrence,
      intervalMinutes: cfg.intervalMinutes,
      timezone: cfg.timezone,
      scheduledAt: cfg.scheduledAt,
      nextRunAt: cfg.nextRunAt,
      startAt: cfg.startAt,
      endAt: cfg.endAt,
      maxExecutions: cfg.maxExecutions,
      executedCount: 0,
      retryCount: cfg.retryCount,
      retryDelayMinutes: cfg.retryDelayMinutes,
      requiresApproval: cfg.requiresApproval,
      mediaSelection: cfg.mediaSelection,
      mediaFolderId: cfg.mediaFolderId,
      mediaIds: cfg.mediaIds,
      caption: cfg.caption,
      hashtags: cfg.hashtags,
      dedupeKey: cfg.dedupeKey,
      pages: { create: cfg.pageIds.map((pageId: string, idx: number) => ({ pageId, sortOrder: idx })) }
    }
  })
  await logAudit({
    accountId: cfg.accountId,
    action: 'automation.task_created',
    message: `Created automation task ${cfg.name}`,
    metadata: { taskId: task.id, contentType: cfg.contentType, pageCount: cfg.pageIds.length, scheduleType: cfg.scheduleType }
  })
  return getAutomationTask(task.id)
}

export async function updateAutomationTask(id: string, input: any) {
  const db = getDb()
  const existing = await db.automationTask.findUnique({ where: { id }, include: { pages: true } })
  if (!existing) throw err('Automation task not found.', 404)
  if (existing.lockedAt) throw err('Cannot edit this task while it is running. Pause or wait for the current run to finish.')
  const open = await db.automationTaskExecution.findFirst({ where: { taskId: id, status: { in: OPEN_RUN } } })
  if (open) {
    throw err(open.status === 'pending_approval'
      ? 'A run is waiting for your approval. Approve or reject it before you edit this task.'
      : 'A run is being published right now. Pause the task or wait for it to finish before you edit.')
  }
  const cfg = await normalizeConfig(input, existing)
  const finished = ['completed', 'failed', 'stopped'].includes(existing.status)
  let status = cfg.enabled ? 'active' : 'paused'
  if (finished && !cfg.enabled && !cfg.scheduleChanged) status = existing.status // A caption edit must not revive or relabel it.
  if (status === 'active' && !cfg.nextRunAt) {
    cfg.nextRunAt = afterRun({ ...cfg, executedCount: existing.executedCount }, new Date()).nextRunAt || new Date()
  }

  await db.$transaction([
  db.automationTaskPage.deleteMany({ where: { taskId: id } }),
  db.automationTask.update({
    where: { id },
    data: {
      name: cfg.name,
      description: cfg.description,
      contentType: cfg.contentType,
      taskType: cfg.taskType,
      accountId: cfg.accountId,
      targetPageId: cfg.targetPageId,
      status,
      enabled: cfg.enabled,
      scheduleType: cfg.scheduleType,
      recurrence: cfg.recurrence,
      intervalMinutes: cfg.intervalMinutes,
      timezone: cfg.timezone,
      scheduledAt: cfg.scheduledAt,
      nextRunAt: cfg.nextRunAt,
      startAt: cfg.startAt,
      endAt: cfg.endAt,
      maxExecutions: cfg.maxExecutions,
      retryCount: cfg.retryCount,
      retryDelayMinutes: cfg.retryDelayMinutes,
      requiresApproval: cfg.requiresApproval,
      mediaSelection: cfg.mediaSelection,
      mediaFolderId: cfg.mediaFolderId,
      mediaIds: cfg.mediaIds,
      caption: cfg.caption,
      hashtags: cfg.hashtags,
      dedupeKey: cfg.dedupeKey,
      lastError: null,
      pages: { create: cfg.pageIds.map((pageId: string, idx: number) => ({ pageId, sortOrder: idx })) }
    }
  })
  ])
  await logAudit({ accountId: cfg.accountId, action: 'automation.task_updated', message: `Updated automation task ${cfg.name}`, metadata: { taskId: id } })
  return getAutomationTask(id)
}

export async function deleteAutomationTask(id: string) {
  const db = getDb()
  const task = await db.automationTask.findUnique({ where: { id }, select: { id: true, name: true, accountId: true, lockedAt: true } })
  if (!task) throw err('Automation task not found.', 404)
  if (task.lockedAt) throw err('Cannot delete this task while it is running.')
  await db.automationTask.update({ where: { id }, data: { status: 'stopped', enabled: false, nextRunAt: null } })
  if (await cancelQueuedRuns(id, 'The automation task was deleted.')) throw err('A run is being published right now. Wait for it to finish, then delete the task.')
  await deleteNotificationsForTask(id)
  await db.automationTask.delete({ where: { id } })
  await logAudit({ accountId: task.accountId || undefined, action: 'automation.task_deleted', message: `Deleted automation task ${task.name}`, metadata: { taskId: id } })
  return { id }
}

/**
 * Withdraws runs that have not reached Facebook yet. Returns true when a run is
 * already being sent; that one finishes and records its real result.
 */
export async function cancelQueuedRuns(taskId: string, reason: string, options?: { keepApprovals?: boolean }): Promise<boolean> {
  const db = getDb()
  const runs = await db.automationTaskExecution.findMany({
    where: { taskId, status: { in: options?.keepApprovals ? ['pending', 'running', 'approved'] : OPEN_RUN } },
    select: { id: true, publishJobId: true }
  })
  let stillPublishing = false
  for (const run of runs) {
    if (run.publishJobId) {
      // Conditional: the scheduler may be starting this very job.
      const cancelled = await db.publishJob.updateMany({
        where: { id: run.publishJobId, status: { in: ['Draft', 'Ready', 'Scheduled', 'Cancelled'] } },
        data: { status: 'Cancelled', lockedAt: null, completedAt: new Date(), lastError: reason }
      })
      if (cancelled.count !== 1) { stillPublishing = true; continue }
      await db.publishJobItem.updateMany({ where: { jobId: run.publishJobId, status: { in: ['Draft', 'Ready', 'Scheduled', 'Failed'] } }, data: { status: 'Cancelled', errorMessage: reason } })
    }
    await db.automationTaskExecution.update({ where: { id: run.id }, data: { status: 'cancelled', error: reason, completedAt: new Date() } })
  }
  return stillPublishing
}

async function transitionTask(id: string, action: 'start' | 'pause' | 'resume' | 'stop') {
  const db = getDb()
  const task = await db.automationTask.findUnique({ where: { id }, include: { executions: { where: { status: { in: OPEN_RUN } } } } })
  if (!task) throw err('Automation task not found.', 404)

  if (action === 'start' || action === 'resume') {
    if (task.lockedAt) throw err('Cannot start or resume while this task is running.')
    const waiting = task.executions.some((x) => x.status === 'pending_approval')
    const nextRunAt = task.executions.length
      ? null // The current run sets the next one when it finishes.
      : task.nextRunAt && task.nextRunAt.getTime() > Date.now() ? task.nextRunAt : new Date()
    await db.automationTask.update({ where: { id }, data: { status: waiting ? 'pending_approval' : 'active', enabled: true, nextRunAt, lastError: null } })
  } else if (action === 'pause') {
    // Status first, so nothing new is queued while we withdraw what is waiting.
    await db.automationTask.update({ where: { id }, data: { status: 'paused', enabled: false, lockedAt: null } })
    await cancelQueuedRuns(id, 'Task paused by user before this run was sent.', { keepApprovals: true })
    await createNotification({
      type: 'task_paused',
      title: 'Automation task paused',
      message: `${task.name} was paused. It will not run until resumed.`,
      dedupeKey: `task_paused:${task.id}:${Date.now()}`,
      taskId: task.id
    })
  } else {
    const reason = 'Task stopped by user.'
    await db.automationTask.update({ where: { id }, data: { status: 'stopped', enabled: false, nextRunAt: null, lockedAt: null, lastError: reason } })
    await cancelQueuedRuns(id, reason)
    await createNotification({
      type: 'task_stopped',
      title: 'Automation task stopped',
      message: `${task.name} was stopped by the user.`,
      dedupeKey: `task_stopped:${task.id}:${Date.now()}`,
      taskId: id
    })
  }
  await logAudit({ accountId: task.accountId || undefined, action: `automation.task_${action}`, message: `${action} automation task ${task.name}`, metadata: { taskId: id } })
  return getAutomationTask(id)
}

export function startAutomationTask(id: string) { return transitionTask(id, 'start') }
export function pauseAutomationTask(id: string) { return transitionTask(id, 'pause') }
export function resumeAutomationTask(id: string) { return transitionTask(id, 'resume') }
export function stopAutomationTask(id: string) { return transitionTask(id, 'stop') }

export async function approveAutomationExecution(taskId: string, executionId: string, note?: string) {
  const db = getDb()
  const task = await db.automationTask.findUnique({ where: { id: taskId } })
  if (!task) throw err('Automation task not found.', 404)
  const execution = await db.automationTaskExecution.findFirst({ where: { id: executionId, taskId } })
  if (!execution) throw err('Approval request not found.', 404)
  if (execution.status !== 'pending_approval') throw err(`Execution is ${execution.status}, not pending approval.`)
  if (task.status === 'paused' || task.status === 'stopped') throw err('Resume this task before you approve its run.')
  if (!execution.publishJobId) throw err('Approval request has no prepared publishing job.')

  const job = await db.publishJob.findUnique({ where: { id: execution.publishJobId }, include: { media: true, items: true } })
  if (!job) throw err('Prepared publishing job was not found.', 404)
  if (!job.media.length) throw err('Prepared media is missing. Edit the task before approving.')
  for (const m of job.media) {
    const file = await db.mediaFile.findUnique({ where: { id: m.mediaId } })
    if (!file || !fs.existsSync(file.filePath)) throw err(`Media file is missing from disk: ${file?.filename || m.mediaId}`)
  }
  const account = await db.facebookAccount.findUnique({ where: { id: job.accountId } })
  if (!account || account.connectionStatus !== 'connected') throw err('Account is not connected. Reconnect before approving.')
  if (account.tokenExpiresAt && account.tokenExpiresAt.getTime() < Date.now()) throw err('Account token has expired. Reconnect before approving.')

  const now = new Date()
  await db.$transaction(async (tx) => {
  const approved = await tx.automationTaskExecution.updateMany({
    where: { id: execution.id, status: 'pending_approval' },
    data: {
      status: 'approved',
      approvalStatus: 'approved',
      approvedBy: 'user',
      approvedAt: now,
      ...(note ? { result: JSON.stringify({ approvalNote: asString(note) }) } : {})
    }
  })
  if (approved.count !== 1) throw err('This run was already decided. Refresh to see its status.', 409)
  await tx.publishJob.update({
    where: { id: job.id },
    data: {
      status: 'Scheduled',
      scheduledAt: now,
      lockedAt: null,
      completedAt: null,
      lastError: null,
      lastSchedulerError: null,
      scheduledBy: 'automation',
      createdBy: 'automation'
    }
  })
  await tx.publishJobItem.updateMany({ where: { jobId: job.id, status: { in: ['Draft', 'Ready', 'Requires Manual Action'] } }, data: { status: 'Scheduled', errorMessage: null } })
  await tx.automationTask.update({ where: { id: taskId }, data: { status: 'active', nextRunAt: null, lockedAt: null, lastError: null } })
  })
  await logAudit({ accountId: task.accountId || undefined, action: 'automation.execution_approved', message: `Approved automation execution ${execution.id}`, metadata: { taskId, executionId, publishJobId: job.id } })
  return getAutomationTask(taskId)
}

export async function rejectAutomationExecution(taskId: string, executionId: string, reason: string) {
  const db = getDb()
  const task = await db.automationTask.findUnique({ where: { id: taskId } })
  if (!task) throw err('Automation task not found.', 404)
  const execution = await db.automationTaskExecution.findFirst({ where: { id: executionId, taskId } })
  if (!execution) throw err('Approval request not found.', 404)
  if (execution.status !== 'pending_approval') throw err(`Execution is ${execution.status}, not pending approval.`)
  const message = asString(reason)
  if (!message) throw err('A rejection reason is required.')

  if (execution.publishJobId) {
    await db.publishJob.update({ where: { id: execution.publishJobId }, data: { status: 'Cancelled', lockedAt: null, completedAt: new Date(), lastError: message } }).catch(() => undefined)
    await db.publishJobItem.updateMany({ where: { jobId: execution.publishJobId }, data: { status: 'Cancelled', errorMessage: message } }).catch(() => undefined)
  }
  await db.automationTaskExecution.update({
    where: { id: execution.id },
    data: {
      status: 'rejected',
      approvalStatus: 'rejected',
      rejectedReason: message,
      error: message,
      completedAt: new Date()
    }
  })
  await db.automationTask.update({
    where: { id: taskId },
    data: {
      // Without a next run time a recurring task would silently never run again.
      ...(task.scheduleType === 'recurring' && task.status !== 'paused'
        ? afterRun(task, new Date())
        : { status: 'paused', enabled: false }),
      lockedAt: null,
      lastError: message
    }
  })
  await createNotification({
    type: 'publish_failed',
    title: 'Automation approval rejected',
    message: `${task.name}: ${message}`,
    dedupeKey: `approval_rejected:${execution.id}`,
    taskId,
    executionId
  })
  await logAudit({ accountId: task.accountId || undefined, action: 'automation.execution_rejected', message: `Rejected automation execution ${execution.id}`, metadata: { taskId, executionId, reason: message } })
  return getAutomationTask(taskId)
}

export async function listAutomationExecutions(filters?: { taskId?: string; pageId?: string; status?: string; accountId?: string; from?: string; to?: string; q?: string }) {
  const db = getDb()
  const where: any = {}
  if (filters?.taskId && filters.taskId !== 'all') where.taskId = filters.taskId
  if (filters?.pageId && filters.pageId !== 'all') where.pageId = filters.pageId
  if (filters?.status && filters.status !== 'all') where.status = filters.status
  if (filters?.accountId && filters.accountId !== 'all') where.accountId = filters.accountId
  if (filters?.from || filters?.to) {
    where.scheduledFor = {}
    if (filters.from) where.scheduledFor.gte = startOfFilterDay(filters.from)
    if (filters.to) where.scheduledFor.lte = endOfFilterDay(filters.to)
  }
  if (filters?.q) {
    const q = asString(filters.q)
    where.OR = [
      { error: { contains: q } },
      { rejectedReason: { contains: q } },
      { task: { name: { contains: q } } },
      { publishJob: { caption: { contains: q } } },
      { publishJob: { items: { some: { page: { pageName: { contains: q } } } } } }
    ]
  }
  return db.automationTaskExecution.findMany({
    where,
    orderBy: [{ scheduledFor: 'desc' }, { createdAt: 'desc' }],
    include: {
      task: { select: { id: true, name: true, contentType: true, status: true } },
      publishJob: {
        select: {
          id: true, status: true, caption: true, scheduledAt: true, lastError: true,
          items: { select: { id: true, status: true, errorMessage: true, postUrl: true, page: { select: { pageName: true } } } }
        }
      }
    },
    take: 300
  })
}

export async function getAutomationExecution(id: string) {
  const db = getDb()
  const execution = await db.automationTaskExecution.findUnique({
    where: { id },
    include: {
      task: { select: { id: true, name: true, contentType: true, status: true } },
      publishJob: { include: { items: { include: { page: { select: { id: true, pageId: true, pageName: true } } } }, media: { include: { media: true } } } }
    }
  })
  if (!execution) throw err('Execution not found.', 404)
  return execution
}

export async function getAutomationTaskConfig(taskId: string) {
  const db = getDb()
  const task = await db.automationTask.findUnique({ where: { id: taskId }, include: { pages: true } })
  if (!task) throw err('Automation task not found.', 404)
  const cfg = await normalizeConfig({}, task, { allowPastSchedule: true })
  return { task, cfg }
}

export function resolveAutomationMedia(task: any) {
  return task.mediaSelection === 'folder'
    ? (task.folderMedia || []).map((m: any) => m.id)
    : (() => { try { return JSON.parse(task.mediaIds || '[]') } catch { return [] } })()
}

export { normalizeTimezone, parseAutomationTime, validateMediaFiles }
