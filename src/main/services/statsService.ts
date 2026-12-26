import { getDb } from '../db'

export async function getDashboardStats() {
  const db = getDb()
  const now = new Date()

  const [
    accounts,
    pages,
    browserSessions,
    mediaFiles,
    videos,
    pictures,
    scheduled,
    published,
    failed,
    upcoming
  ] = await Promise.all([
    db.facebookAccount.count(),
    db.facebookPage.count(),
    db.browserSession.count(),
    db.mediaFile.count(),
    db.mediaFile.count({ where: { mediaType: 'video' } }),
    db.mediaFile.count({ where: { mediaType: 'image' } }),
    db.publishJob.count({ where: { status: { in: ['Scheduled', 'Ready'] }, scheduledAt: { not: null } } }),
    db.publishingHistory.count({ where: { status: 'published' } }),
    db.publishingHistory.count({ where: { status: 'failed' } }),
    db.publishJob.count({ where: { status: { in: ['Scheduled', 'Ready'] }, scheduledAt: { gte: now } } })
  ])

  const scheduledFailed = await db.publishJob.count({ where: { scheduledAt: { not: null }, status: 'Failed' } })

  const recentHistory = await db.publishingHistory.findMany({
    orderBy: { publishedAt: 'desc' },
    take: 8,
    include: {
      page: { select: { id: true, pageName: true, account: { select: { accountName: true } } } },
      media: { select: { filename: true, mediaType: true } }
    }
  })

  const upcomingJobs = await db.publishJob.findMany({
    where: { status: { in: ['Scheduled', 'Ready'] }, scheduledAt: { gte: now } },
    orderBy: { scheduledAt: 'asc' },
    take: 8,
    include: {
      account: { select: { accountName: true } },
      items: { include: { page: { select: { id: true, pageName: true } } }, take: 3 },
      media: { include: { media: { select: { filename: true, mediaType: true } } }, take: 1 }
    }
  })

  return {
    totals: {
      accounts,
      pages,
      browserSessions,
      mediaFiles,
      videos,
      pictures,
      scheduled,
      published,
      failed,
      upcoming,
      scheduledFailed
    },
    recentHistory,
    upcomingPosts: upcomingJobs
  }
}
