import { getDb } from '../db'

export async function listHistory() {
  const db = getDb()
  return db.publishingHistory.findMany({
    orderBy: { publishedAt: 'desc' },
    include: {
      page: { include: { account: { select: { id: true, accountName: true } } } },
      media: { select: { id: true, filename: true, mediaType: true } }
    },
    take: 200
  })
}
