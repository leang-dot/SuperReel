import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'
import {
  API, MOCK, api, appEnv, dbUrlFor, migrate, resetDb, seedAccountAndMedia, start, stopChild, summarize, waitFor
} from './_qa-phase7-harness.mjs'

const { dbPath, url: DATABASE_URL } = dbUrlFor('phase8-backend.db')
const results = []
function check(name, ok, detail = '') { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`) }

let mock = null
let app = null
let prisma = null

try {
  await resetDb(dbPath)
  await migrate(DATABASE_URL)
  prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } })
  mock = start('mock-p8', 'node', ['scripts/mock-meta.mjs'], { MOCK_META_PORT: '4399' })
  await waitFor(`${MOCK}/__state`, 30000)
  app = start('app-p8', 'npm', ['run', 'dev'], appEnv(DATABASE_URL))
  await waitFor(`${API}/api/health`, 120000)
  await delay(2000)

  const tables = await prisma.$queryRaw`SELECT name FROM sqlite_master WHERE type='table' AND name IN ('PageInsightSnapshot','AnalyticsSyncState')`
  check('Phase 8 migration creates analytics tables', tables.length === 2, JSON.stringify(tables))

  const seeded = await seedAccountAndMedia('Phase8', check)

  // Create a real local publish history record (manual publish via existing Phase 5 flow) so analytics has local truth.
  const job = await api('/api/publishing/jobs', {
    method: 'POST',
    body: JSON.stringify({
      accountId: seeded.account.id,
      pageIds: [seeded.page.id],
      contentType: 'picture',
      mediaIds: [seeded.image.id],
      caption: 'phase8 analytics publish',
      hashtags: '#phase8',
      mode: 'ready',
      confirm: true
    })
  })
  const published = await api(`/api/publishing/jobs/${job.id}/publish`, { method: 'POST', body: JSON.stringify({ confirm: true }) })
  check('seed publish completed for analytics', published.status === 'Published', published.status)

  // Create a failed publish to ensure failure counts are real.
  const failJob = await api('/api/publishing/jobs', {
    method: 'POST',
    body: JSON.stringify({ accountId: seeded.account.id, pageIds: [seeded.failPage.id], contentType: 'picture', mediaIds: [seeded.image.id], caption: 'phase8 fail', mode: 'ready', confirm: true })
  })
  const failed = await api(`/api/publishing/jobs/${failJob.id}/publish`, { method: 'POST', body: JSON.stringify({ confirm: true }) }).catch((e) => ({ status: 'Failed', error: e.message }))
  check('seed failed publish recorded as failed', failed.status === 'Failed' || String(failed.error || '').length > 0, failed.status || failed.error)

  // Overview (local only, no Meta sync yet)
  const overview = await api('/api/analytics/overview?range=last_30d')
  check('analytics overview returns report metadata', overview.range?.timezone === 'Asia/Phnom_Penh' && overview.range?.preset === 'last_30d', JSON.stringify(overview.range))
  check('overview includes local totals', overview.totals?.published >= 1 && overview.totals?.failed >= 1, JSON.stringify(overview.totals))
  check('overview includes byDay and content type series', Array.isArray(overview.byDay) && overview.byDay.length >= 1 && Array.isArray(overview.byContentType), `days=${overview.byDay?.length}`)
  check('overview includes page/account performance', Array.isArray(overview.pagePerformance) && Array.isArray(overview.accountPerformance) && overview.pagePerformance.length >= 2, `pages=${overview.pagePerformance?.length}`)
  check('overview includes automation totals', overview.automationTotals && typeof overview.automationTotals.runs === 'number')

  const pageRow = overview.pagePerformance.find((p) => p.pageId === seeded.page.pageId || p.pageRowId === seeded.page.id)
  check('published page shows real published count', pageRow && pageRow.published >= 1, JSON.stringify(pageRow))
  const failRow = overview.pagePerformance.find((p) => p.pageId === seeded.failPage.pageId || p.pageRowId === seeded.failPage.id)
  check('failed page shows real failed count', failRow && failRow.failed >= 1, JSON.stringify(failRow))

  // Content performance rows are local history
  check('content performance contains real history rows', Array.isArray(overview.contentPerformance) && overview.contentPerformance.some((r) => r.status === 'published' && r.postId), `rows=${overview.contentPerformance?.length}`)
  check('failed content row has no fake post id', overview.contentPerformance.some((r) => r.status === 'failed' && !r.postId))

  // Filters: by page
  const pageFiltered = await api(`/api/analytics/overview?range=last_30d&pageId=${encodeURIComponent(seeded.page.id)}`)
  check('page filter narrows content rows', pageFiltered.contentPerformance.every((r) => r.pageRowId === seeded.page.id) && pageFiltered.contentPerformance.length >= 1)
  // Filters: content type
  const typeFiltered = await api('/api/analytics/overview?range=last_30d&contentType=reel')
  check('content type filter works (reel has zero)', typeFiltered.totals.published === 0 && typeFiltered.totals.failed === 0 && typeFiltered.contentPerformance.length === 0, JSON.stringify(typeFiltered.totals))
  // Search
  const searchFiltered = await api('/api/analytics/overview?range=last_30d&q=phase8%20analytics%20publish')
  check('search filter finds matching content', searchFiltered.contentPerformance.length >= 1 && searchFiltered.contentPerformance.every((r) => (r.caption || '').includes('phase8 analytics publish')))

  // Date range custom
  const today = new Date().toISOString().slice(0, 10)
  const custom = await api(`/api/analytics/overview?range=custom&from=${today}&to=${today}`)
  check('custom range is accepted', custom.range?.preset === 'custom' && custom.range?.sinceDate === today)

  // Meta sync (mock)
  const sync = await api('/api/analytics/sync', { method: 'POST', body: JSON.stringify({ range: 'last_30d', accountId: seeded.account.id }) })
  check('meta insights sync returns totals', sync.totals && sync.totals.pages >= 2 && sync.totals.ok >= 1, JSON.stringify(sync.totals))
  check('meta sync persisted snapshots', (await prisma.pageInsightSnapshot.count()) >= 6)

  const afterSync = await api(`/api/analytics/overview?range=last_30d&accountId=${encodeURIComponent(seeded.account.id)}`)
  const syncedPage = (afterSync.pageInsights || []).find((p) => p.pageRowId === seeded.page.id)
  check('synced page has Meta metric values', syncedPage && syncedPage.metrics?.page_impressions?.status === 'ok' && typeof syncedPage.metrics.page_impressions.value === 'number', JSON.stringify(syncedPage?.metrics?.page_impressions))
  check('synced page includes lastSyncedAt', Boolean(syncedPage?.lastSyncedAt))
  check('metric catalog is returned', Array.isArray(afterSync.metricCatalog) && afterSync.metricCatalog.some((m) => m.key === 'page_impressions'))

  // Unavailable metric handling: mark a real metric as unsupported and ensure it remains explicit (no fake zero).
  await prisma.pageInsightSnapshot.updateMany({ where: { pageId: seeded.page.id, metric: 'page_follows', rangePreset: 'last_30d', sinceDate: afterSync.range.sinceDate, untilDate: afterSync.range.untilDate }, data: { status: 'unsupported', value: null, note: 'Unsupported metric for this Page', syncedAt: new Date() } })
  const afterUnsupported = await api(`/api/analytics/overview?range=last_30d&pageId=${encodeURIComponent(seeded.page.id)}`)
  const unsupportedMetric = (afterUnsupported.pageInsights?.[0]?.metrics || {}).page_follows
  check('unsupported metric shown explicitly (not fabricated)', unsupportedMetric?.status === 'unsupported' && unsupportedMetric?.value === null, JSON.stringify(unsupportedMetric))

  // Export CSV
  const exportRes = await fetch(`${API}/api/analytics/export?range=last_30d&format=csv`)
  const csv = await exportRes.text()
  check('CSV export returns attachment', exportRes.ok && (exportRes.headers.get('content-type') || '').includes('text/csv') && csv.includes('# SuperReel Analytics Export'))
  check('CSV contains metadata and sections', csv.includes('rangePreset') && csv.includes('# Publishing By Day (Local)') && csv.includes('# Meta Page Insights'))
  check('CSV contains local real rows', csv.includes('phase8 analytics publish'))
  check('CSV marks unavailable metrics explicitly', csv.includes('unsupported') || csv.includes('not_synced'))

  // JSON export
  const jsonRes = await fetch(`${API}/api/analytics/export?range=last_30d&format=json`)
  const jsonBody = await jsonRes.json()
  check('JSON export returns full report object', jsonBody?.range?.timezone === 'Asia/Phnom_Penh' && Array.isArray(jsonBody?.contentPerformance))

  // No token exposure
  const raw = JSON.stringify(afterSync) + csv + JSON.stringify(jsonBody)
  check('no access tokens exposed in analytics payload/export', !raw.includes('mock_page_token') && !raw.includes('EAA') && !raw.includes('access_token'))

  summarize(results)
} catch (err) {
  check('Phase 8 backend QA run', false, err?.stack || err?.message || String(err))
  summarize(results)
} finally {
  try { await prisma?.$disconnect() } catch {}
  await stopChild(app, 'app')
  await stopChild(mock, 'mock')
}
