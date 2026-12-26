import { getDb } from '../db'
import { logAudit } from './auditService'
import { createPublishJob, getPublishJob } from './publishService'
import { createNotification } from './notificationService'
import { getAutomationTaskConfig } from './automationService'

const STALE_LOCK_MS = 10 * 60 * 1000
let automationRunning = false

function failedMessage(error: any): string {
  return String(error?.message || error || 'Automation execution failed')
}

function isPermanentFailure(message: string): boolean {
  return /invalid media|permission|missing required|not connected|expired|manual|unsupported/i.test(message)
}

function nextRunAfter(task: any, from: Date): Date | null {
  if (task.scheduleType !== 'recurring') return null
  if (task.recurrence === 'custom') return new Date(from.getTime() + Math.max(1, task.intervalMinutes || 60) * 60_000)
  if (task.recurrence === 'weekly') return new Date(from.getTime() + 7 * 24 * 60 * 60_000)
  return new Date(from.getTime() + 24 * 60 * 60_000)
}

function canRunAgain(task: any, when: Date): boolean {
  if (task.endAt && when.getTime() > new Date(task.endAt).getTime()) return false
  if (task.maxExecutions && task.executedCount >= task.maxExecutions) return false
  return true
}

async function recoverStaleTasks() {
  const db = getDb()
  const staleBefore = new Date(Date.now() - STALE_LOCK_MS)
  const stale = await db.automationTask.findMany({
    where: { lockedAt: { not: null, lt: staleBefore }, status: { in: ['active', 'pending_approval'] } },
    select: { id: true, name: true, accountId: true, retryCount: true, retryDelayMinutes: true }
  })
  let recovered = 0
  for (const task of stale) {
    const retryAt = new Date(Date.now() + Math.max(1, task.retryDelayMinutes) * 60_000)
    await db.automationTask.update({
      where: { id: task.id },
      data: {
        lockedAt: null,
        status: 'active',
        enabled: true,
        nextRunAt: retryAt,
        lastError: 'Recovered after app restart or stale lock. No fake success was recorded.'
      }
    })
    await db.automationTaskExecution.updateMany({
      where: { taskId: task.id, status: { in: ['running', 'approved', 'pending', 'pending_approval'] } },
      data: { status: 'cancelled', error: 'Recovered after app restart or stale lock.', completedAt: new Date() }
    })
    await createNotification({
      type: 'retry_scheduled',
      title: 'Automation recovered after restart',
      message: `${task.name} was recovered and will retry at ${retryAt.toISOString()}. No fake success was recorded.`,
      dedupeKey: `task_recovered:${task.id}:${retryAt.getTime()}`,
      taskId: task.id,
      metadata: { retryAt: retryAt.toISOString() }
    }).catch(() => undefined)
    await logAudit({ accountId: task.accountId || undefined, level: 'warn', action: 'automation.recovered', message: `Recovered stale automation task ${task.id}`, metadata: { taskId: task.id, retryAt: retryAt.toISOString() } }).catch(() => undefined)
    recovered++
  }
  return recovered
}

async function resolveMediaIds(task: any, cfg: any): Promise<string[]> {
  if (task.mediaSelection !== 'folder') {
    const raw = cfg.mediaIds
    if (Array.isArray(raw)) return raw.map(String).filter(Boolean)
    if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw)
        return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : []
      } catch {
        return []
      }
    }
    return []
  }
  const db = getDb()
  const where: any = { folderId: task.mediaFolderId }
  if (cfg.contentType === 'reel') where.mediaType = 'video'
  if (cfg.contentType === 'picture') where.mediaType = 'image'
  const media = await db.mediaFile.findMany({ where, orderBy: { createdAt: 'asc' } })
  if (cfg.contentType === 'picture') return media.slice(0, 10).map((m: any) => m.id)
  return media.slice(0, 1).map((m: any) => m.id)
}

async function createPreparedJob(task: any, cfg: any, scheduledFor: Date, attempt: number) {
  const db = getDb()
  const mediaIds = await resolveMediaIds(task, cfg)
  if (mediaIds.length === 0) throw new Error('No eligible media is available for this task.')
  // Use the current time for the PublishJob so an overdue task can still use the
  // existing Phase 6 creation/validation flow. The original due time stays in
  // the execution ledger for audit/ordering.
  const jobDueAt = new Date(Date.now() + 1000)
  const job = await createPublishJob({
    accountId: cfg.accountId,
    pageIds: cfg.pageIds,
    contentType: cfg.contentType,
    mediaIds,
    caption: cfg.caption || '',
    hashtags: cfg.hashtags || '',
    scheduledAt: jobDueAt.toISOString(),
    mode: cfg.requiresApproval ? 'draft' : 'scheduled',
    timezone: cfg.timezone
  } as any)
  await db.publishJob.update({
    where: { id: job.id },
    data: { createdBy: 'automation', scheduledBy: 'automation' }
  })
  const dedupeKey = `execution:${task.id}:${scheduledFor.toISOString()}:${attempt}`
  const existing = await db.automationTaskExecution.findUnique({ where: { dedupeKey } })
  if (existing) return { execution: existing, created: false }
  const execution = await db.automationTaskExecution.create({
    data: {
      taskId: task.id,
      publishJobId: job.id,
      dedupeKey,
      scheduledFor,
      attempt,
      retryCount: attempt - 1,
      status: cfg.requiresApproval ? 'pending_approval' : 'approved',
      approvalStatus: cfg.requiresApproval ? 'pending' : 'not_required',
      accountId: cfg.accountId,
      pageId: cfg.pageIds[0] || null,
      contentType: cfg.contentType,
      result: JSON.stringify({ pageIds: cfg.pageIds, mediaIds })
    }
  })
  return { execution, created: true }
}

async function prepareDueTask(task: any) {
  const db = getDb()
  const now = new Date()
  const claimed = await db.automationTask.updateMany({
    where: { id: task.id, status: 'active', enabled: true, lockedAt: null, nextRunAt: { not: null, lte: now } },
    data: { lockedAt: now }
  })
  if (claimed.count !== 1) return false

  let execution: any = null
  let taskCfg: any = null
  let attempt = 1
  let scheduledFor: Date = now
  try {
    const { task: freshTask, cfg } = await getAutomationTaskConfig(task.id)
    taskCfg = cfg
    if (!canRunAgain(freshTask, now)) {
      await db.automationTask.update({
        where: { id: task.id },
        data: { status: 'completed', enabled: false, nextRunAt: null, lockedAt: null, lastRunAt: now }
      })
      return true
    }

    const priorAttempts = await db.automationTaskExecution.findMany({ where: { taskId: task.id }, select: { attempt: true }, orderBy: { attempt: 'desc' } })
    attempt = Math.max(1, (priorAttempts[0]?.attempt || 0) + 1)
    scheduledFor = freshTask.nextRunAt || now
    if (freshTask.contentType === 'story') {
      const reason = 'Official Facebook Page Story publishing is not supported by Graph API. Complete the Story manually in Browser Manager; SuperReel will not fake a publish.'
      execution = await db.automationTaskExecution.create({
        data: {
          taskId: task.id,
          dedupeKey: `execution:${task.id}:${scheduledFor.toISOString()}:${attempt}`,
          scheduledFor,
          attempt,
          retryCount: attempt - 1,
          status: 'requires_manual_action',
          error: reason,
          completedAt: now,
          accountId: cfg.accountId,
          pageId: cfg.pageIds[0] || null,
          contentType: 'story'
        }
      })
      await db.automationTask.update({
        where: { id: task.id },
        data: { status: 'failed', enabled: false, nextRunAt: null, lockedAt: null, lastRunAt: now, lastError: reason, executedCount: { increment: 1 } }
      })
      await createNotification({
        type: 'publish_failed',
        title: 'Automation needs manual Story action',
        message: `${freshTask.name}: ${reason}`,
        dedupeKey: `story_manual:${execution.id}`,
        taskId: task.id,
        executionId: execution.id
      }).catch(() => undefined)
      await logAudit({ accountId: cfg.accountId, level: 'warn', action: 'automation.story_manual', message: reason, metadata: { taskId: task.id, executionId: execution.id } }).catch(() => undefined)
      return true
    }

    const prepared = await createPreparedJob(freshTask, cfg, scheduledFor, attempt)
    execution = prepared.execution
    if (!prepared.created) {
      await db.automationTask.update({ where: { id: task.id }, data: { lockedAt: null, lastRunAt: now } })
      return true
    }

    if (cfg.requiresApproval) {
      await db.automationTask.update({
        where: { id: task.id },
        data: { status: 'pending_approval', lockedAt: null, nextRunAt: null, lastRunAt: now }
      })
      await createNotification({
        type: 'approval_required',
        title: 'Automation approval required',
        message: `${freshTask.name} is waiting for your approval before publishing.`,
        dedupeKey: `approval_required:${execution.id}`,
        taskId: task.id,
        executionId: execution.id,
        publishJobId: execution.publishJobId
      }).catch(() => undefined)
      await logAudit({ accountId: cfg.accountId, action: 'automation.approval_required', message: `Approval required for automation task ${freshTask.name}`, metadata: { taskId: task.id, executionId: execution.id, publishJobId: execution.publishJobId } }).catch(() => undefined)
      return true
    }

    await db.automationTask.update({
      where: { id: task.id },
      data: { status: 'active', lockedAt: null, nextRunAt: scheduledFor, lastRunAt: now }
    })
    await createNotification({
      type: 'task_started',
      title: 'Automation task queued for publishing',
      message: `${freshTask.name} prepared a publishing job for ${cfg.pageIds.length} Page(s).`,
      dedupeKey: `task_started:${execution.id}`,
      taskId: task.id,
      executionId: execution.id,
      publishJobId: execution.publishJobId
    }).catch(() => undefined)
    await logAudit({ accountId: cfg.accountId, action: 'automation.queued', message: `Automation task ${freshTask.name} queued publishing job ${execution.publishJobId}`, metadata: { taskId: task.id, executionId: execution.id, publishJobId: execution.publishJobId } })
    return true
  } catch (error: any) {
    const message = failedMessage(error)
    if (!execution) {
      const dedupeKey = `execution:${task.id}:${scheduledFor.toISOString()}:${attempt}`
      const existing = await db.automationTaskExecution.findUnique({ where: { dedupeKey } }).catch(() => null)
      if (existing) execution = existing
      else execution = await db.automationTaskExecution.create({
        data: {
          taskId: task.id,
          dedupeKey,
          scheduledFor,
          attempt,
          retryCount: attempt - 1,
          status: 'failed',
          error: message,
          completedAt: new Date(),
          accountId: taskCfg?.accountId || task.accountId || null,
          pageId: taskCfg?.pageIds?.[0] || task.targetPageId || null,
          contentType: taskCfg?.contentType || task.contentType || null
        }
      }).catch(() => null)
    }
    if (execution) {
      await db.automationTaskExecution.update({ where: { id: execution.id }, data: { status: 'failed', error: message, completedAt: new Date() } }).catch(() => undefined)
    }

    const configuredRetries = Number(taskCfg?.retryCount ?? task.retryCount ?? 0)
    const retriesUsed = Number(execution?.retryCount ?? attempt - 1)
    const retryable = !isPermanentFailure(message) && retriesUsed < configuredRetries
    const retryDelayMinutes = Number(taskCfg?.retryDelayMinutes ?? task.retryDelayMinutes ?? 5)
    const retryAt = retryable ? new Date(Date.now() + Math.max(1, retryDelayMinutes) * 60_000) : null

    await db.automationTask.update({
      where: { id: task.id },
      data: {
        lockedAt: null,
        status: retryable ? 'active' : 'failed',
        enabled: retryable,
        nextRunAt: retryAt,
        lastError: message
      }
    }).catch(() => undefined)
    await createNotification({
      type: retryable ? 'retry_scheduled' : 'publish_failed',
      title: retryable ? 'Automation task will retry' : 'Automation task failed',
      message: retryable
        ? `${task.name}: ${message} Retry ${retriesUsed + 1} of ${configuredRetries} is scheduled for ${retryAt!.toISOString()}.`
        : `${task.name}: ${message} No fake success was recorded.`,
      dedupeKey: retryable ? `task_retry:${task.id}:${retryAt!.getTime()}` : `task_failed:${task.id}:${attempt}`,
      taskId: task.id,
      executionId: execution?.id || null
    }).catch(() => undefined)
    await logAudit({ accountId: taskCfg?.accountId || task.accountId || undefined, level: 'error', action: 'automation.prepare_failed', message, metadata: { taskId: task.id, executionId: execution?.id || null, retryable, retriesUsed, configuredRetries } }).catch(() => undefined)
    return false
  }
}

export async function runAutomationTick() {
  if (automationRunning) return { skipped: true, reason: 'automation_tick_in_progress' }
  automationRunning = true
  try {
    const db = getDb()
    const recovered = await recoverStaleTasks().catch((e) => { console.error('[automation] recovery error', e); return 0 })
    const now = new Date()
    const due = await db.automationTask.findMany({
      where: { status: 'active', enabled: true, lockedAt: null, nextRunAt: { not: null, lte: now } },
      orderBy: { nextRunAt: 'asc' },
      take: 5,
      select: { id: true, name: true, accountId: true, targetPageId: true, contentType: true, retryCount: true, retryDelayMinutes: true }
    })
    let prepared = 0
    for (const row of due) {
      if (await prepareDueTask(row as any)) prepared++
    }
    return { skipped: false, prepared, recovered, at: now.toISOString() }
  } finally {
    automationRunning = false
  }
}

/**
 * Called by the Phase 6 scheduler after a PublishJob created by automation finishes.
 * It only records the real result returned by publishService; it never publishes itself.
 */
export async function finalizeAutomationJob(jobId: string) {
  const db = getDb()
  const execution = await db.automationTaskExecution.findFirst({ where: { publishJobId: jobId }, orderBy: { createdAt: 'desc' } })
  if (!execution) return { linked: false }
  const job = await getPublishJob(jobId)
  const task = await db.automationTask.findUnique({ where: { id: execution.taskId } })
  if (!task) return { linked: false }
  const now = new Date()
  const publishedItems = job.items.filter((i: any) => i.status === 'Published')
  const failedItems = job.items.filter((i: any) => i.status === 'Failed')
  const published = job.status === 'Published' && publishedItems.length === job.items.length && failedItems.length === 0
  const permanentlyFailed = isPermanentFailure(job.lastError || failedItems[0]?.errorMessage || '')

  let nextRunAt: Date | null = null
  let status = 'active'
  let enabled = true
  let retryScheduled = false

  if (published) {
    status = task.scheduleType === 'recurring' ? 'active' : 'completed'
    enabled = task.scheduleType === 'recurring'
    nextRunAt = canRunAgain({ ...task, executedCount: task.executedCount + 1 }, now) ? nextRunAfter(task, now) : null
    if (!nextRunAt && task.scheduleType === 'recurring') { status = 'completed'; enabled = false }
  } else if (execution.retryCount < task.retryCount && !permanentlyFailed) {
    nextRunAt = new Date(now.getTime() + Math.max(1, task.retryDelayMinutes) * 60_000)
    retryScheduled = true
  } else {
    status = 'failed'
    enabled = false
    nextRunAt = null
  }

  const result = {
    published: publishedItems.map((i: any) => ({ pageId: i.pageId, postId: i.platformPostId, postUrl: i.postUrl })),
    failed: failedItems.map((i: any) => ({ pageId: i.pageId, error: i.errorMessage })),
    jobStatus: job.status
  }
  await db.automationTaskExecution.update({
    where: { id: execution.id },
    data: {
      status: published ? 'published' : (retryScheduled ? 'failed' : 'failed'),
      startedAt: execution.startedAt || new Date(execution.createdAt),
      completedAt: now,
      result: JSON.stringify(result),
      error: published ? null : (job.lastError || failedItems[0]?.errorMessage || `Publishing job finished as ${job.status}.`)
    }
  })
  await db.automationTask.update({
    where: { id: task.id },
    data: {
      status,
      enabled,
      nextRunAt,
      lockedAt: null,
      lastRunAt: now,
      lastResult: JSON.stringify(result),
      lastError: published ? null : (job.lastError || failedItems[0]?.errorMessage || `Publishing job finished as ${job.status}.`),
      executedCount: { increment: published ? 1 : 0 }
    }
  })
  if (published) {
    await createNotification({
      type: 'publish_succeeded',
      title: 'Automation published successfully',
      message: `${task.name} published to ${publishedItems.length} Page(s).`,
      dedupeKey: `publish_succeeded:${execution.id}`,
      taskId: task.id,
      executionId: execution.id,
      publishJobId: jobId,
      metadata: result
    }).catch(() => undefined)
  } else if (retryScheduled) {
    await createNotification({
      type: 'retry_scheduled',
      title: 'Automation publish failed; retry scheduled',
      message: `${task.name} will retry at ${nextRunAt?.toISOString()}. No fake success was recorded.`,
      dedupeKey: `publish_retry:${execution.id}:${execution.attempt}`,
      taskId: task.id,
      executionId: execution.id,
      publishJobId: jobId
    }).catch(() => undefined)
  } else {
    await createNotification({
      type: 'publish_failed',
      title: 'Automation publish failed',
      message: `${task.name}: ${job.lastError || failedItems[0]?.errorMessage || job.status}. No fake success was recorded.`,
      dedupeKey: `publish_failed:${execution.id}`,
      taskId: task.id,
      executionId: execution.id,
      publishJobId: jobId
    }).catch(() => undefined)
  }
  await logAudit({
    accountId: task.accountId || undefined,
    level: published ? 'info' : 'warn',
    action: published ? 'automation.published' : 'automation.failed',
    message: `Automation task ${task.name} finished as ${published ? 'published' : job.status}`,
    metadata: { taskId: task.id, executionId: execution.id, publishJobId: jobId, retryScheduled }
  }).catch(() => undefined)
  return { linked: true, published, retryScheduled, nextRunAt: nextRunAt?.toISOString() || null }
}

export function isAutomationTickRunning() {
  return automationRunning
}

export function getAutomationState() {
  return { ticking: automationRunning }
}

export async function runAutomationNow() {
  return runAutomationTick()
}

export async function recoverAutomationOnStartup() {
  return recoverStaleTasks()
}
