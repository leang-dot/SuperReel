import { getDb } from '../db'

export async function listTasks() {
  const db = getDb()
  return db.automationTask.findMany({
    orderBy: { createdAt: 'desc' },
    include: {
      targetPage: { include: { account: { select: { id: true, accountName: true } } } }
    },
    take: 200
  })
}
