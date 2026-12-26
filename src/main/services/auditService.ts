import { getDb } from '../db'

export async function logAudit(params: {
  accountId?: string | null
  level?: 'info' | 'warn' | 'error'
  action: string
  message: string
  metadata?: unknown
}): Promise<void> {
  try {
    const db = getDb()
    await db.auditLog.create({
      data: {
        accountId: params.accountId ?? null,
        level: params.level ?? 'info',
        action: params.action,
        message: params.message,
        metadata: params.metadata ? JSON.stringify(params.metadata) : null
      }
    })
  } catch (err: any) {
    // Never crash app because of audit logging (including stale FK references during QA/cleanup).
    if (err?.code === 'P2003') return
    console.error('[audit] failed to write log', err?.message || err)
  }
}
