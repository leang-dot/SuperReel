import { getDb } from '../db'

export async function listHistory() {
  const db = getDb()
  return db.publishingHistory.findMany({
    orderBy: { publishedAt: 'desc' },
    include: {
      page: { select: { id: true, pageId: true, pageName: true, accountId: true, profilePictureUrl: true, connectionStatus: true, account: { select: { id: true, accountName: true } } } },
      media: { select: { id: true, filename: true, mediaType: true } }
    },
    take: 200
  })
}
