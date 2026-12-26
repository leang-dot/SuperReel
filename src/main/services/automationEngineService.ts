import { getDb } from '../db'
import { logAudit } from './auditService'
import { cancelPublishJob, createPublishJob, getPublishJob } from './publishService'
import { createNotification } from './notificationService'
import { cancelQueuedRuns, getAutomationTaskConfig } from './automationService'
import { afterRun, canRunAgain } from './automationSchedule'

const STALE_LOCK_MS = 10 * 60 * 1000
const REEL_PROCESSING_GRACE_MS = 30 * 60 * 1000
const OPEN_RUN = ['pending', 'running', 'pending_approval', 'approved']
const FINISHED_JOB = ['Published', 'Failed', 'Cancelled', 'Needs Verification', 'Requires Manual Action', 'Manual Completed']
let automationRunning = false

function failedMessage(error: any): string {
  return String(error?.message || error || 'Automation execution failed')
}

function isPermanentFailure(message: string): boolean {
  return /invalid media|permission|missing required|not connected|expired|manual|unsupported/i.test(message)
}

async function recoverStaleTasks(maxLockAgeMs: number) {
  const db = getDb()
  const stale = await db.automationTask.findMany({
    where: { lockedAt: { not: null, lt: new Date(Date.now() - maxLockAgeMs) }, status: { in: ['active', 'pending_approval'] } },
    select: { id: true, name: true, accountId: true, retryDelayMinutes: true }
  })
  let recovered = 0
  for (const task of stale) {
    const reason = 'Recovered after app restart or stale lock.'
    const stillPublishing = await cancelQueuedRuns(task.id, reason)
    const retryAt = stillPublishing ? null : new Date(Date.now() + Math.max(1, task.retryDelayMinutes) * 60_000)
    await db.automationTask.update({
      where: { id: task.id },
      data: { lockedAt: null, status: 'active', enabled: true, nextRunAt: retryAt, lastError: `${reason} No fake success was recorded.` }
    })
    if (retryAt) await createNotification({
      type: 'retry_scheduled',
      title: 'Automation recovered after restart',
      message: `${task.name} was recovered and will retry at ${retryAt.toISOString()}. No fake success was recorded.`,
      dedupeKey: `task_recovered:${task.id}:${retryAt.getTime()}`,
      taskId: task.id,
      metadata: { retryAt: retryAt.toISOString() }
    }).catch(() => undefined)
    await logAudit({ accountId: task.accountId || undefined, level: 'warn', action: 'automation.recovered', message: `Recovered stale automation task ${task.id}`, metadata: { taskId: task.id, retryAt: retryAt?.toISOString() || null } }).catch(() => undefined)
    recovered++
  }
  return recovered
}

async function resolveMediaIds(task: any, cfg: any): Promise<string[]> {
  if (task.mediaSelection !== 'folder') {
    try {
      const parsed = JSON.parse(cfg.mediaIds || '[]')
      return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : []
    } catch {
      return []
    }
  }
  const where: any = { folderId: task.mediaFolderId }
  if (cfg.contentType === 'reel') where.mediaType = 'video'
  if (cfg.contentType === 'picture') where.mediaType = 'image'
  const media = await getDb().mediaFile.findMany({ where, orderBy: { createdAt: 'asc' }, take: cfg.contentType === 'picture' ? 10 : 1 })
  return media.map((m) => m.id)
}

type Plan = { attempt: number; pageIds: string[]; mediaIds: string[] }

/**
 * A retry continues the failed run: the attempt number goes up and Pages that
 * already have this exact post are left out. Any other run starts at attempt 1.
 */
async function planRun(task: any, cfg: any): Promise<Plan> {
  const mediaIds = await resolveMediaIds(task, cfg)
  if (!mediaIds.length) throw new Error('No eligible media is available for this task.')
  const history = await getDb().automationTaskExecution.findMany({
    where: { taskId: task.id, status: { not: 'cancelled' } },
    orderBy: { createdAt: 'desc' },
    take: 20,
    include: { publishJob: { include: { items: true, media: { orderBy: { sortOrder: 'asc' } } } } }
  })
  const last = history[0]
  const continues = last?.status === 'failed' && (task.scheduleType === 'one_time' || last.retryCount < task.retryCount)
  if (!continues) return { attempt: 1, pageIds: cfg.pageIds, mediaIds }

  const done = new Set<string>()
  for (const run of history) {
    if (run.status !== 'failed') break
    const job = run.publishJob
    const samePost = job && job.contentType === cfg.contentType && (job.caption || '') === (cfg.caption || '') &&
      (job.hashtags || '') === (cfg.hashtags || '') && job.media.map((m) => m.mediaId).join() === mediaIds.join()
    if (samePost) for (const item of job.items) if (['Published', 'Needs Verification'].includes(item.status)) done.add(item.pageId)
    if (run.attempt === 1) break
  }
  return { attempt: last.attempt + 1, pageIds: cfg.pageIds.filter((id: string) => !done.has(id)), mediaIds }
}

/** The task was paused, stopped or changed while its run was being prepared. */
class TaskChangedError extends Error {}

/** The job, its execution and the task move together, so a crash can never queue the same run twice. */
async function queueRun(task: any, cfg: any, plan: Plan, scheduledFor: Date, lockedAt: Date) {
  const db = getDb()
  const job = await createPublishJob({
    accountId: cfg.accountId,
    pageIds: plan.pageIds,
    contentType: cfg.contentType,
    mediaIds: plan.mediaIds,
    caption: cfg.caption || '',
    hashtags: cfg.hashtags || '',
    scheduledAt: new Date().toISOString(),
    mode: 'draft',
    timezone: cfg.timezone
  })
  try {
    return await db.$transaction(async (tx) => {
      const moved = await tx.automationTask.updateMany({
        where: { id: task.id, status: 'active', lockedAt },
        // No next run until this one is finished: finalizeAutomationJob sets it.
        data: { status: cfg.requiresApproval ? 'pending_approval' : 'active', lockedAt: null, nextRunAt: null, lastRunAt: lockedAt }
      })
      if (moved.count !== 1) throw new TaskChangedError()
      const status = cfg.requiresApproval ? 'Draft' : 'Scheduled'
      await tx.publishJob.update({ where: { id: job.id }, data: { status, createdBy: 'automation', scheduledBy: 'automation' } })
      await tx.publishJobItem.updateMany({ where: { jobId: job.id }, data: { status } })
      return tx.automationTaskExecution.create({
        data: {
          taskId: task.id,
          publishJobId: job.id,
          dedupeKey: `execution:${task.id}:${scheduledFor.toISOString()}:${plan.attempt}`,
          scheduledFor,
          attempt: plan.attempt,
          retryCount: plan.attempt - 1,
          status: cfg.requiresApproval ? 'pending_approval' : 'approved',
          approvalStatus: cfg.requiresApproval ? 'pending' : 'not_required',
          accountId: cfg.accountId,
          pageId: plan.pageIds[0] || null,
          contentType: cfg.contentType,
          result: JSON.stringify({ pageIds: plan.pageIds, mediaIds: plan.mediaIds })
        }
      })
    })
  } catch (e) {
    await cancelPublishJob(job.id).catch(() => undefined)
    throw e
  }
}

async function prepareDueTask(row: { id: string; name: string; accountId: string | null; retryCount: number; retryDelayMinutes: number }) {
  const db = getDb()
  const now = new Date()
  const claimed = await db.automationTask.updateMany({
    where: { id: row.id, status: 'active', enabled: true, lockedAt: null, nextRunAt: { not: null, lte: now } },
    data: { lockedAt: now }
  })
  if (claimed.count !== 1) return false
  const updateIfMine = (data: any) => db.automationTask.updateMany({ where: { id: row.id, lockedAt: now }, data: { lockedAt: null, ...data } })

  let cfg: any = null
  let attempt = 1
  let scheduledFor = now
  try {
    const loaded = await getAutomationTaskConfig(row.id)
    const task = loaded.task
    cfg = loaded.cfg
    scheduledFor = task.nextRunAt || now

    const open = await db.automationTaskExecution.findFirst({ where: { taskId: row.id, status: { in: OPEN_RUN } } })
    if (open) {
      await updateIfMine({ nextRunAt: null, ...(open.status === 'pending_approval' ? { status: 'pending_approval' } : {}) })
      return false
    }
    // Someone pressed Retry on the failed job itself, so let that finish first.
    const retrying = await db.automationTaskExecution.findFirst({ where: { taskId: row.id, publishJob: { status: { in: ['Uploading', 'Scheduled'] } } } })
    if (retrying) {
      await updateIfMine({})
      return false
    }
    if (!canRunAgain(task, now)) {
      await updateIfMine({ status: 'completed', enabled: false, nextRunAt: null, lastRunAt: now })
      return true
    }

    if (task.contentType === 'story') {
      const reason = 'Official Facebook Page Story publishing is not supported by Graph API. Complete the Story manually in Browser Manager; SuperReel will not fake a publish.'
      const execution = await db.automationTaskExecution.create({
        data: {
          taskId: row.id,
          dedupeKey: `execution:${row.id}:${scheduledFor.toISOString()}:1`,
          scheduledFor,
          attempt: 1,
          status: 'requires_manual_action',
          error: reason,
          completedAt: now,
          accountId: cfg.accountId,
          pageId: cfg.pageIds[0] || null,
          contentType: 'story'
        }
      })
      await updateIfMine({ status: 'failed', enabled: false, nextRunAt: null, lastRunAt: now, lastError: reason, executedCount: { increment: 1 } })
      await createNotification({
        type: 'publish_failed',
        title: 'Automation needs manual Story action',
        message: `${task.name}: ${reason}`,
        dedupeKey: `story_manual:${execution.id}`,
        taskId: row.id,
        executionId: execution.id
      }).catch(() => undefined)
      await logAudit({ accountId: cfg.accountId, level: 'warn', action: 'automation.story_manual', message: reason, metadata: { taskId: row.id, executionId: execution.id } }).catch(() => undefined)
      return true
    }

    const plan = await planRun(task, cfg)
    attempt = plan.attempt
    if (!plan.pageIds.length) {
      await updateIfMine({ ...afterRun({ ...task, executedCount: task.executedCount + 1 }, now), executedCount: { increment: 1 }, lastRunAt: now, lastError: null })
      return true
    }
    const execution = await queueRun(task, cfg, plan, scheduledFor, now)

    const approval = Boolean(cfg.requiresApproval)
    await createNotification({
      type: approval ? 'approval_required' : 'task_started',
      title: approval ? 'Automation approval required' : 'Automation task queued for publishing',
      message: approval
        ? `${task.name} is waiting for your approval before publishing.`
        : `${task.name} prepared a publishing job for ${plan.pageIds.length} Page(s).`,
      dedupeKey: `${approval ? 'approval_required' : 'task_started'}:${execution.id}`,
      taskId: row.id,
      executionId: execution.id,
      publishJobId: execution.publishJobId
    }).catch(() => undefined)
    await logAudit({
      accountId: cfg.accountId,
      action: approval ? 'automation.approval_required' : 'automation.queued',
      message: approval ? `Approval required for automation task ${task.name}` : `Automation task ${task.name} queued publishing job ${execution.publishJobId}`,
      metadata: { taskId: row.id, executionId: execution.id, publishJobId: execution.publishJobId }
    }).catch(() => undefined)
    return true
  } catch (error: any) {
    if (error instanceof TaskChangedError) return false
    const message = failedMessage(error)
    const retriesUsed = attempt - 1
    const retryable = !isPermanentFailure(message) && retriesUsed < row.retryCount
    const retryAt = retryable ? new Date(Date.now() + Math.max(1, row.retryDelayMinutes) * 60_000) : null
    const execution = await db.automationTaskExecution.create({
      data: {
        taskId: row.id,
        dedupeKey: `execution:${row.id}:${scheduledFor.toISOString()}:${attempt}`,
        scheduledFor,
        attempt,
        retryCount: retriesUsed,
        status: 'failed',
        error: message,
        completedAt: new Date(),
        accountId: cfg?.accountId || row.accountId || null,
        pageId: cfg?.pageIds?.[0] || null,
        contentType: cfg?.contentType || null
      }
    }).catch(() => null)
    const updated = await updateIfMine({ status: retryable ? 'active' : 'failed', enabled: retryable, nextRunAt: retryAt, lastError: message })
    if (updated.count) await createNotification({
      type: retryable ? 'retry_scheduled' : 'publish_failed',
      title: retryable ? 'Automation task will retry' : 'Automation task failed',
      message: retryable
        ? `${row.name}: ${message} Retry ${retriesUsed + 1} of ${row.retryCount} is scheduled for ${retryAt!.toISOString()}.`
        : `${row.name}: ${message} No fake success was recorded.`,
      dedupeKey: retryable ? `task_retry:${row.id}:${retryAt!.getTime()}` : `task_failed:${row.id}:${scheduledFor.getTime()}:${attempt}`,
      taskId: row.id,
      executionId: execution?.id || null
    }).catch(() => undefined)
    await logAudit({ accountId: cfg?.accountId || row.accountId || undefined, level: 'error', action: 'automation.prepare_failed', message, metadata: { taskId: row.id, executionId: execution?.id || null, retryable, retriesUsed, configuredRetries: row.retryCount } }).catch(() => undefined)
    return false
  }
}

/** Records results that nobody reported: after a crash, a user's Cancel or Retry, or a late Reel result. */
async function reconcileRuns() {
  const db = getDb()
  const open = await db.automationTaskExecution.findMany({
    where: { status: { in: ['approved', 'running'] }, publishJob: { status: { in: FINISHED_JOB } } },
    select: { publishJobId: true }
  })
  for (const run of open) await finalizeAutomationJob(run.publishJobId!)

  const fixedLater = await db.automationTaskExecution.findMany({
    where: { status: 'failed', publishJob: { status: 'Published' } },
    include: { task: true }
  })
  for (const run of fixedLater) {
    const { task } = run
    const latest = await db.automationTaskExecution.findFirst({ where: { taskId: task.id }, orderBy: { createdAt: 'desc' }, select: { id: true } })
    const moveOn = latest?.id === run.id && ['active', 'failed'].includes(task.status)
    await db.$transaction([
      db.automationTaskExecution.update({ where: { id: run.id }, data: { status: 'published', error: null } }),
      db.automationTask.update({
        where: { id: task.id },
        data: {
          executedCount: { increment: 1 },
          ...(moveOn ? { ...afterRun({ ...task, executedCount: task.executedCount + 1 }, new Date()), lastError: null } : {})
        }
      })
    ])
  }
}

export async function runAutomationTick() {
  if (automationRunning) return { skipped: true, reason: 'automation_tick_in_progress' }
  automationRunning = true
  try {
    const db = getDb()
    const recovered = await recoverStaleTasks(STALE_LOCK_MS).catch((e) => { console.error('[automation] recovery error', e); return 0 })
    await reconcileRuns().catch((e) => console.error('[automation] reconcile error', e))
    const now = new Date()
    const due = await db.automationTask.findMany({
      where: { status: 'active', enabled: true, lockedAt: null, nextRunAt: { not: null, lte: now } },
      orderBy: { nextRunAt: 'asc' },
      take: 5,
      select: { id: true, name: true, accountId: true, retryCount: true, retryDelayMinutes: true }
    })
    let prepared = 0
    for (const row of due) {
      if (await prepareDueTask(row)) prepared++
    }
    return { skipped: false, prepared, recovered, at: now.toISOString() }
  } finally {
    automationRunning = false
  }
}

/**
 * Called when a PublishJob created by automation has finished. It only records
 * the real result returned by publishService; it never publishes itself.
 * Safe to call twice, and it never restarts a task the user paused or stopped.
 */
export async function finalizeAutomationJob(jobId: string) {
  const db = getDb()
  const execution = await db.automationTaskExecution.findFirst({ where: { publishJobId: jobId }, orderBy: { createdAt: 'desc' }, include: { task: true } })
  if (!execution || !['approved', 'running'].includes(execution.status)) return { linked: false }
  const job = await getPublishJob(jobId)
  if (!FINISHED_JOB.includes(job.status)) return { linked: true, pending: true }

  const now = new Date()
  const { task } = execution
  const publishedItems = job.items.filter((i) => i.status === 'Published')
  const failedItems = job.items.filter((i) => i.status === 'Failed')
  const unverified = job.items.filter((i) => i.status === 'Needs Verification')
  if (unverified.some((i) => i.platformPostId && i.lastAttemptAt && now.getTime() - i.lastAttemptAt.getTime() < REEL_PROCESSING_GRACE_MS)) {
    return { linked: true, pending: true } // Facebook is still processing the Reel.
  }

  const published = job.status === 'Published' && publishedItems.length === job.items.length
  const cancelled = job.status === 'Cancelled'
  const error = published ? null : cancelled
    ? 'This run was cancelled in the Scheduler.'
    : job.lastError || failedItems[0]?.errorMessage || `Publishing job finished as ${job.status}.`
  // A post that may already be live is never sent again automatically.
  const retryScheduled = !published && !cancelled && failedItems.length > 0 &&
    execution.retryCount < task.retryCount && !failedItems.every((i) => isPermanentFailure(i.errorMessage || ''))

  const counted = { ...task, executedCount: task.executedCount + (published ? 1 : 0) }
  let next: { status: string; enabled: boolean; nextRunAt: Date | null }
  if (retryScheduled) next = { status: 'active', enabled: true, nextRunAt: new Date(now.getTime() + Math.max(1, task.retryDelayMinutes) * 60_000) }
  else if (published || (task.scheduleType === 'recurring' && (cancelled || unverified.length))) next = afterRun(counted, now)
  else next = { status: cancelled ? 'stopped' : 'failed', enabled: false, nextRunAt: null }
  if (task.status === 'stopped') next = { status: 'stopped', enabled: false, nextRunAt: null }
  if (task.status === 'paused' && next.status === 'active') next = { status: 'paused', enabled: false, nextRunAt: next.nextRunAt }

  const result = {
    published: publishedItems.map((i) => ({ pageId: i.pageId, pageName: i.page?.pageName, postId: i.platformPostId, postUrl: i.postUrl })),
    failed: failedItems.map((i) => ({ pageId: i.pageId, pageName: i.page?.pageName, error: i.errorMessage })),
    needsVerification: unverified.map((i) => ({ pageId: i.pageId, pageName: i.page?.pageName })),
    jobStatus: job.status
  }
  const recorded = await db.$transaction(async (tx) => {
    const closed = await tx.automationTaskExecution.updateMany({
      where: { id: execution.id, status: execution.status },
      data: {
        status: published ? 'published' : cancelled ? 'cancelled' : 'failed',
        startedAt: execution.startedAt || execution.createdAt,
        completedAt: now,
        result: JSON.stringify(result),
        error
      }
    })
    if (closed.count !== 1) return false
    await tx.automationTask.update({
      where: { id: task.id },
      data: { ...next, lockedAt: null, lastRunAt: now, lastResult: JSON.stringify(result), lastError: error, ...(published ? { executedCount: { increment: 1 } } : {}) }
    })
    return true
  })
  if (!recorded) return { linked: true, published }

  if (!cancelled) {
    const partial = publishedItems.length ? `${publishedItems.length} of ${job.items.length} Pages were published. ` : ''
    await createNotification({
      type: published ? 'publish_succeeded' : retryScheduled ? 'retry_scheduled' : 'publish_failed',
      title: published ? 'Automation published successfully'
        : retryScheduled ? 'Automation publish failed; retry scheduled'
          : unverified.length ? 'Check this post on Facebook' : 'Automation publish failed',
      message: published ? `${task.name} published to ${publishedItems.length} Page(s).`
        : retryScheduled ? `${task.name}: ${partial}The failed Page(s) will be tried again at ${next.nextRunAt?.toISOString()}. No fake success was recorded.`
          : `${task.name}: ${partial}${error} No fake success was recorded.`,
      dedupeKey: published ? `publish_succeeded:${execution.id}` : retryScheduled ? `publish_retry:${execution.id}:${execution.attempt}` : `publish_failed:${execution.id}`,
      taskId: task.id,
      executionId: execution.id,
      publishJobId: jobId,
      metadata: result
    }).catch(() => undefined)
  }
  await logAudit({
    accountId: task.accountId || undefined,
    level: published ? 'info' : 'warn',
    action: published ? 'automation.published' : cancelled ? 'automation.cancelled' : 'automation.failed',
    message: `Automation task ${task.name} finished as ${published ? 'published' : job.status}`,
    metadata: { taskId: task.id, executionId: execution.id, publishJobId: jobId, retryScheduled }
  }).catch(() => undefined)
  return { linked: true, published, retryScheduled, nextRunAt: next.nextRunAt?.toISOString() || null }
}

export function isAutomationTickRunning() {
  return automationRunning
}

export function getAutomationState() {
  return { ticking: automationRunning }
}

/** Only one SuperReel can run at a time, so at startup every lock is left over from the last session. */
export async function recoverAutomationOnStartup() {
  return recoverStaleTasks(0)
}
