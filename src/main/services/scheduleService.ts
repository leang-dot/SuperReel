import { getDb } from '../db'

export async function listScheduledPosts() {
  const db = getDb()
  return db.scheduledPost.findMany({
    orderBy: { scheduledAt: 'asc' },
    include: {
      page: { include: { account: { select: { id: true, accountName: true } } } },
      media: { select: { id: true, filename: true, mediaType: true, filePath: true } }
    },
    take: 200
  })
}
