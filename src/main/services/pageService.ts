import { getDb } from '../db'

const pageFields = {
  id: true,
  accountId: true,
  pageId: true,
  pageName: true,
  category: true,
  profilePictureUrl: true,
  connectionStatus: true,
  lastErrorMessage: true,
  tasksCount: true,
  createdAt: true,
  updatedAt: true,
  account: { select: { id: true, accountName: true, connectionStatus: true } }
} as const

export async function listPages(accountId?: string) {
  const db = getDb()
  return db.facebookPage.findMany({
    where: accountId ? { accountId } : undefined,
    orderBy: [{ accountId: 'asc' }, { pageName: 'asc' }],
    select: pageFields
  })
}
