import { getDb } from '../db'
import { logAudit } from './auditService'

export type AutomationNotificationType =
  | 'task_started'
  | 'publish_succeeded'
  | 'publish_failed'
  | 'approval_required'
  | 'task_paused'
  | 'retry_scheduled'
  | 'task_stopped'

function err(message: string, status = 400): Error & { status: number } {
  const e = new Error(message) as Error & { status: number }
  e.status = status
  return e
}

function safeMetadata(metadata?: unknown): string | null {
  if (metadata === undefined || metadata === null) return null
  try { return JSON.stringify(metadata) } catch { return null }
}

/**
 * Creates an in-app notification once per dedupe key. Repeating the same event
 * (for example a duplicated tick or restart recovery) never creates a second row.
 */
export async function createNotification(params: {
  type: AutomationNotificationType
  title: string
  message: string
  dedupeKey: string
  taskId?: string | null
  executionId?: string | null
  publishJobId?: string | null
  metadata?: unknown
}) {
  const db = getDb()
  const type = String(params.type || '').trim()
  const allowed: AutomationNotificationType[] = [
    'task_started', 'publish_succeeded', 'publish_failed', 'approval_required',
    'task_paused', 'retry_scheduled', 'task_stopped'
  ]
  if (!allowed.includes(type as AutomationNotificationType)) throw err(`Invalid notification type: ${type}`)
  const dedupeKey = String(params.dedupeKey || '').trim()
  if (!dedupeKey) throw err('Notification dedupe key is required.')

  const notification = await db.automationNotification.upsert({
    where: { dedupeKey },
    create: {
      type,
      title: String(params.title || 'Automation').slice(0, 200),
      message: String(params.message || '').slice(0, 2000),
      dedupeKey,
      taskId: params.taskId || null,
      executionId: params.executionId || null,
      publishJobId: params.publishJobId || null,
      metadata: safeMetadata(params.metadata)
    },
    update: {}
  })
  return notification
}

export async function listNotifications(filters?: { status?: string; taskId?: string; limit?: number }) {
  const db = getDb()
  const where: any = {}
  if (filters?.status && filters.status !== 'all') where.status = filters.status
  if (filters?.taskId && filters.taskId !== 'all') where.taskId = filters.taskId
  return db.automationNotification.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: Math.min(Math.max(Number(filters?.limit) || 200, 1), 500),
    include: {
      task: { select: { id: true, name: true, status: true } },
      execution: { select: { id: true, status: true, attempt: true, scheduledFor: true } }
    }
  })
}

export async function unreadNotificationCount() {
  const db = getDb()
  return db.automationNotification.count({ where: { status: 'unread' } })
}

export async function markNotificationRead(id: string) {
  const db = getDb()
  const existing = await db.automationNotification.findUnique({ where: { id } })
  if (!existing) throw err('Notification not found', 404)
  return db.automationNotification.update({
    where: { id },
    data: { status: 'read', readAt: existing.readAt || new Date() }
  })
}

export async function markAllNotificationsRead() {
  const db = getDb()
  return db.automationNotification.updateMany({ where: { status: 'unread' }, data: { status: 'read', readAt: new Date() } })
}

export async function deleteNotificationsForTask(taskId: string) {
  const db = getDb()
  await db.automationNotification.deleteMany({ where: { taskId } })
  await logAudit({ level: 'info', action: 'automation.notifications_cleared', message: `Cleared notifications for automation task ${taskId}`, metadata: { taskId } })
}
