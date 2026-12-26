import { getDb } from '../db'
import { logAudit } from './auditService'
import { decryptSecret } from './cryptoService'
import { getPageAccessToken, MetaApiError, metaGetWithToken } from './metaService'

export const ANALYTICS_TIMEZONE = 'Asia/Phnom_Penh'

export type AnalyticsRangePreset = 'today' | 'last_7d' | 'last_30d' | 'last_90d' | 'this_month' | 'previous_month' | 'custom'

export type AnalyticsFilters = {
  range?: AnalyticsRangePreset
  from?: string
  to?: string
  accountId?: string
  pageId?: string
  contentType?: string
  taskId?: string
  q?: string
  sort?: string
  tz?: string
}

type ResolvedRange = {
  preset: AnalyticsRangePreset
  timezone: string
  sinceDate: string
  untilDate: string
  sinceUtc: Date
  untilUtcExclusive: Date
  label: string
}

type InsightMetricDef = {
  key: string
  label: string
  period: 'day' | 'lifetime'
  description: string
}

const PAGE_METRICS: InsightMetricDef[] = [
  { key: 'page_impressions', label: 'Page impressions', period: 'day', description: 'Times Page content was seen (Meta Insights; may be unavailable depending on Page/API permissions).' },
  { key: 'page_impressions_unique', label: 'Unique page impressions', period: 'day', description: 'People who saw Page content (Meta Insights; may be unavailable).' },
  { key: 'page_post_engagements', label: 'Post engagements', period: 'day', description: 'Engagements on Page posts (Meta Insights; may be unavailable).' },
  { key: 'page_follows', label: 'Page follows', period: 'day', description: 'New Page follows (Meta Insights; may be unavailable).' },
  { key: 'page_daily_follows_unique', label: 'Daily unique follows', period: 'day', description: 'Unique follows per day (Meta Insights; may be unavailable).' },
  { key: 'page_video_views', label: 'Page video views', period: 'day', description: 'Video views on Page (Meta Insights; may be unavailable).' }
]

function err(message: string, status = 400): Error & { status: number } {
  const e = new Error(message) as Error & { status: number }
  e.status = status
  return e
}

function pad(n: number) { return String(n).padStart(2, '0') }

function ymdInTz(date: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date)
  const get = (t: string) => parts.find((p) => p.type === t)?.value || ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days, 12, 0, 0))
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`
}

function monthRange(ymd: string, offsetMonths: number): { since: string; until: string } {
  const [y, m] = ymd.split('-').map(Number)
  const first = new Date(Date.UTC(y, m - 1 + offsetMonths, 1, 12, 0, 0))
  const last = new Date(Date.UTC(y, m + offsetMonths, 0, 12, 0, 0))
  return {
    since: `${first.getUTCFullYear()}-${pad(first.getUTCMonth() + 1)}-01`,
    until: `${last.getUTCFullYear()}-${pad(last.getUTCMonth() + 1)}-${pad(last.getUTCDate())}`
  }
}

function tzOffsetMinutes(tz: string, date: Date): number {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  })
  const parts = Object.fromEntries(fmt.formatToParts(date).filter((p) => p.type !== 'literal').map((p) => [p.type, p.value])) as any
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second))
  return (asUtc - date.getTime()) / 60000
}

function zonedStartOfDayUtc(ymd: string, tz: string): Date {
  const [y, m, d] = ymd.split('-').map(Number)
  const guess = new Date(Date.UTC(y, m - 1, d, 0, 0, 0))
  const offset = tzOffsetMinutes(tz, guess)
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0) - offset * 60000)
}

function zonedEndOfDayUtc(ymd: string, tz: string): Date {
  const start = zonedStartOfDayUtc(ymd, tz)
  return new Date(start.getTime() + 24 * 60 * 60 * 1000)
}

export function resolveAnalyticsRange(filters: AnalyticsFilters = {}): ResolvedRange {
  const timezone = (filters.tz || ANALYTICS_TIMEZONE).trim() || ANALYTICS_TIMEZONE
  try { new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date()) } catch { throw err(`Invalid timezone: ${timezone}`) }
  const preset = (filters.range || 'last_30d') as AnalyticsRangePreset
  const today = ymdInTz(new Date(), timezone)
  let sinceDate = today
  let untilDate = today
  if (preset === 'today') {
    sinceDate = today; untilDate = today
  } else if (preset === 'last_7d') {
    sinceDate = addDaysYmd(today, -6); untilDate = today
  } else if (preset === 'last_30d') {
    sinceDate = addDaysYmd(today, -29); untilDate = today
  } else if (preset === 'last_90d') {
    sinceDate = addDaysYmd(today, -89); untilDate = today
  } else if (preset === 'this_month') {
    const r = monthRange(today, 0); sinceDate = r.since; untilDate = today < r.until ? today : r.until
  } else if (preset === 'previous_month') {
    const r = monthRange(today, -1); sinceDate = r.since; untilDate = r.until
  } else if (preset === 'custom') {
    sinceDate = (filters.from || '').slice(0, 10)
    untilDate = (filters.to || '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(sinceDate) || !/^\d{4}-\d{2}-\d{2}$/.test(untilDate)) {
      throw err('Custom range requires valid from/to dates (YYYY-MM-DD).')
    }
    if (sinceDate > untilDate) throw err('Custom range start must be before or equal to end.')
  } else {
    throw err(`Invalid range preset: ${preset}`)
  }
  return {
    preset,
    timezone,
    sinceDate,
    untilDate,
    sinceUtc: zonedStartOfDayUtc(sinceDate, timezone),
    untilUtcExclusive: zonedEndOfDayUtc(untilDate, timezone),
    label: `${sinceDate} to ${untilDate} (${timezone})`
  }
}

function rangeDays(range: ResolvedRange): string[] {
  const days: string[] = []
  for (let d = range.sinceDate; d <= range.untilDate; d = addDaysYmd(d, 1)) days.push(d)
  return days
}

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function classifyMetaError(error: unknown): { status: string; message: string } {
  if (error instanceof MetaApiError) {
    const msg = error.message || 'Meta API error'
    if (error.isTokenProblem) return { status: 'no_permission', message: msg }
    if (/permission|not authorized|oauth|access/i.test(msg) || error.code === 'OAuthException') return { status: 'no_permission', message: msg }
    if (/rate limit|too many|request limit|throttl/i.test(msg) || error.subcode === 4 || error.code === '4') return { status: 'error', message: `Rate limited by Meta: ${msg}` }
    if (/not supported|unsupported|unknown metric|invalid metric|deprecated/i.test(msg)) return { status: 'unsupported', message: msg }
    return { status: 'error', message: msg }
  }
  const msg = error instanceof Error ? error.message : String(error)
  if (/permission|not authorized|oauth|access|token/i.test(msg)) return { status: 'no_permission', message: msg }
  if (/rate limit|too many|throttl/i.test(msg)) return { status: 'error', message: `Rate limited by Meta: ${msg}` }
  return { status: 'error', message: msg }
}

async function getPageToken(accountId: string, pageRow: any): Promise<{ token: string | null; reason?: string }> {
  // prefer Page token, fall back to account token
  if (pageRow.encryptedPageToken) {
    try { return { token: decryptSecret(pageRow.encryptedPageToken) } } catch { /* fall through */ }
  }
  const db = getDb()
  const account = await db.facebookAccount.findUnique({ where: { id: accountId }, select: { encryptedAccessToken: true, connectionStatus: true, tokenExpiresAt: true } })
  if (!account?.encryptedAccessToken) return { token: null, reason: 'No access token available. Reconnect the account.' }
  if (account.connectionStatus !== 'connected') return { token: null, reason: `Account connection status is ${account.connectionStatus}.` }
  if (account.tokenExpiresAt && account.tokenExpiresAt.getTime() < Date.now()) return { token: null, reason: 'Access token has expired. Reconnect the account.' }
  try { return { token: decryptSecret(account.encryptedAccessToken) } } catch { return { token: null, reason: 'Stored token could not be decrypted.' } }
}

async function fetchPageMetric(params: {
  pageId: string
  pageGraphId: string
  token: string
  metric: InsightMetricDef
  range: ResolvedRange
}): Promise<{ status: string; value: number | null; valueJson: string | null; note: string | null }> {
  const since = Math.floor(params.range.sinceUtc.getTime() / 1000)
  const until = Math.floor((params.range.untilUtcExclusive.getTime() - 1000) / 1000)
  try {
    const body = await metaGetWithToken<any>(`/${encodeURIComponent(params.pageGraphId)}/insights`, params.token, {
      metric: params.metric.key,
      period: params.metric.period,
      since: String(since),
      until: String(until)
    })
    const rows = Array.isArray(body?.data) ? body.data : []
    const metricRow = rows.find((r: any) => r?.name === params.metric.key) || rows[0]
    if (!metricRow) {
      return { status: 'unavailable', value: null, valueJson: null, note: 'Meta returned no data for this metric in the selected range.' }
    }
    const values = Array.isArray(metricRow.values) ? metricRow.values : []
    // sum numeric day values; for lifetime take last
    let value: number | null = null
    if (params.metric.period === 'lifetime') {
      const last = values[values.length - 1]
      value = typeof last?.value === 'number' ? last.value : (typeof last?.value === 'object' ? null : numOrNull(last?.value))
      return { status: 'ok', value, valueJson: JSON.stringify(metricRow), note: null }
    }
    let sum = 0
    let sawNumber = false
    for (const v of values) {
      if (typeof v?.value === 'number') { sum += v.value; sawNumber = true }
      else if (v?.value && typeof v.value === 'object') {
        // some metrics return object maps; sum numeric entries
        for (const n of Object.values(v.value)) { if (typeof n === 'number') { sum += n; sawNumber = true } }
      }
    }
    if (!sawNumber && values.length === 0) {
      return { status: 'unavailable', value: null, valueJson: JSON.stringify(metricRow), note: 'Meta returned no values for this metric in the selected range.' }
    }
    return { status: sawNumber ? 'ok' : 'unavailable', value: sawNumber ? sum : null, valueJson: JSON.stringify(metricRow), note: sawNumber ? null : 'Metric value was not numeric.' }
  } catch (error) {
    const classified = classifyMetaError(error)
    return { status: classified.status, value: null, valueJson: null, note: classified.message }
  }
}

async function upsertSnapshot(data: {
  accountId: string
  pageId: string
  metric: string
  period: string
  rangePreset: string
  sinceDate: string
  untilDate: string
  value: number | null
  valueJson: string | null
  status: string
  note: string | null
  syncedAt: Date | null
}) {
  const db = getDb()
  const where = {
    pageId_metric_period_sinceDate_untilDate_rangePreset: {
      pageId: data.pageId,
      metric: data.metric,
      period: data.period,
      sinceDate: data.sinceDate ?? '',
      untilDate: data.untilDate ?? '',
      rangePreset: data.rangePreset
    }
  } as any
  return db.pageInsightSnapshot.upsert({
    where,
    create: {
      accountId: data.accountId,
      pageId: data.pageId,
      metric: data.metric,
      period: data.period,
      rangePreset: data.rangePreset ?? '',
      sinceDate: data.sinceDate ?? '',
      untilDate: data.untilDate ?? '',
      value: data.value,
      valueJson: data.valueJson,
      status: data.status,
      source: 'meta_insights',
      note: data.note,
      syncedAt: data.syncedAt
    },
    update: {
      value: data.value,
      valueJson: data.valueJson,
      status: data.status,
      note: data.note,
      syncedAt: data.syncedAt,
      fetchedAt: new Date()
    }
  })
}

async function upsertSyncState(data: {
  scopeType: string
  scopeId: string | null
  rangePreset: string | null
  sinceDate: string | null
  untilDate: string | null
  status: string
  lastSyncedAt: Date | null
  lastError: string | null
  metadata?: unknown
}) {
  const db = getDb()
  const where = {
    scopeType_scopeId_rangePreset_sinceDate_untilDate: {
      scopeType: data.scopeType,
      scopeId: data.scopeId ?? '',
      rangePreset: data.rangePreset ?? '',
      sinceDate: data.sinceDate ?? '',
      untilDate: data.untilDate
    }
  } as any
  return db.analyticsSyncState.upsert({
    where,
    create: {
      scopeType: data.scopeType,
      scopeId: data.scopeId ?? '',
      rangePreset: data.rangePreset ?? '',
      sinceDate: data.sinceDate ?? '',
      untilDate: data.untilDate ?? '',
      status: data.status,
      lastSyncedAt: data.lastSyncedAt,
      lastError: data.lastError,
      metadata: data.metadata ? JSON.stringify(data.metadata) : null
    },
    update: {
      status: data.status,
      lastSyncedAt: data.lastSyncedAt,
      lastError: data.lastError,
      metadata: data.metadata ? JSON.stringify(data.metadata) : null
    }
  })
}

export async function syncPageInsights(filters: AnalyticsFilters = {}) {
  const db = getDb()
  const range = resolveAnalyticsRange(filters)
  const pageWhere: any = {}
  if (filters.accountId && filters.accountId !== 'all') pageWhere.accountId = filters.accountId
  if (filters.pageId && filters.pageId !== 'all') pageWhere.id = filters.pageId
  const pages = await db.facebookPage.findMany({
    where: pageWhere,
    include: { account: { select: { id: true, accountName: true, connectionStatus: true, tokenExpiresAt: true } } },
    orderBy: { pageName: 'asc' }
  })
  if (filters.pageId && filters.pageId !== 'all' && pages.length === 0) throw err('Page not found for analytics sync.', 404)

  let ok = 0
  let unavailable = 0
  let errors = 0
  const pageResults: any[] = []

  for (const page of pages) {
    const tokenResult = await getPageToken(page.accountId, page)
    const pageMetricResults: any[] = []
    if (!tokenResult.token) {
      for (const metric of PAGE_METRICS) {
        await upsertSnapshot({
          accountId: page.accountId, pageId: page.id, metric: metric.key, period: metric.period,
          rangePreset: range.preset, sinceDate: range.sinceDate, untilDate: range.untilDate,
          value: null, valueJson: null, status: 'no_permission', note: tokenResult.reason || 'No token available.', syncedAt: new Date()
        })
        unavailable++
        pageMetricResults.push({ metric: metric.key, status: 'no_permission', note: tokenResult.reason || 'No token available.' })
      }
      await upsertSyncState({
        scopeType: 'page', scopeId: page.id, rangePreset: range.preset, sinceDate: range.sinceDate, untilDate: range.untilDate,
        status: 'error', lastSyncedAt: new Date(), lastError: tokenResult.reason || 'No token available.',
        metadata: { accountId: page.accountId, pageGraphId: page.pageId }
      })
      pageResults.push({ pageId: page.id, pageName: page.pageName, status: 'error', metrics: pageMetricResults })
      continue
    }

    let pageOk = 0
    let pageErr = 0
    for (const metric of PAGE_METRICS) {
      const result = await fetchPageMetric({
        pageId: page.id,
        pageGraphId: page.pageId,
        token: tokenResult.token,
        metric,
        range
      })
      await upsertSnapshot({
        accountId: page.accountId, pageId: page.id, metric: metric.key, period: metric.period,
        rangePreset: range.preset, sinceDate: range.sinceDate, untilDate: range.untilDate,
        value: result.value, valueJson: result.valueJson, status: result.status, note: result.note, syncedAt: new Date()
      })
      if (result.status === 'ok') { ok++; pageOk++ }
      else if (result.status === 'error') { errors++; pageErr++ }
      else { unavailable++ }
      pageMetricResults.push({ metric: metric.key, status: result.status, value: result.value, note: result.note })
    }
    const pageStatus = pageErr > 0 && pageOk === 0 ? 'error' : (pageErr > 0 || unavailable > 0 ? 'partial' : 'ok')
    await upsertSyncState({
      scopeType: 'page', scopeId: page.id, rangePreset: range.preset, sinceDate: range.sinceDate, untilDate: range.untilDate,
      status: pageStatus, lastSyncedAt: new Date(), lastError: pageMetricResults.find((m: any) => m.note && m.status !== 'ok')?.note || null,
      metadata: { accountId: page.accountId, pageGraphId: page.pageId, metricCount: PAGE_METRICS.length }
    })
    pageResults.push({ pageId: page.id, pageName: page.pageName, status: pageStatus, metrics: pageMetricResults })
  }

  const overallStatus = pages.length === 0 ? 'never' : (errors > 0 && ok === 0 ? 'error' : (errors > 0 || unavailable > 0 ? 'partial' : 'ok'))
  await upsertSyncState({
    scopeType: (filters.pageId && filters.pageId !== 'all') ? 'page' : ((filters.accountId && filters.accountId !== 'all') ? 'account' : 'global'),
    scopeId: (filters.pageId && filters.pageId !== 'all' ? filters.pageId : (filters.accountId && filters.accountId !== 'all' ? filters.accountId : null)),
    rangePreset: range.preset, sinceDate: range.sinceDate, untilDate: range.untilDate,
    status: overallStatus, lastSyncedAt: new Date(), lastError: overallStatus === 'ok' ? null : 'One or more metrics were unavailable or failed. See per-page details.',
    metadata: { pages: pages.length, ok, unavailable, errors }
  })

  await logAudit({
    accountId: filters.accountId || undefined,
    action: 'analytics.insights_synced',
    message: `Synced Meta insights for ${pages.length} Page(s): ${ok} ok, ${unavailable} unavailable, ${errors} errors`,
    metadata: { range: range.preset, sinceDate: range.sinceDate, untilDate: range.untilDate, pages: pages.length, ok, unavailable, errors }
  })

  return {
    range,
    status: overallStatus,
    syncedAt: new Date().toISOString(),
    totals: { pages: pages.length, ok, unavailable, errors },
    pages: pageResults,
    supportedMetrics: PAGE_METRICS
  }
}

function dayBucket(date: Date, tz: string): string {
  return ymdInTz(date, tz)
}

function statusGroup(status: string): 'published' | 'failed' | 'manual' | 'cancelled' | 'other' {
  const s = (status || '').toLowerCase()
  if (s === 'published') return 'published'
  if (s === 'failed') return 'failed'
  if (s === 'manual_completed' || s === 'requires_manual_action' || s === 'manual completed' || s === 'requires manual action') return 'manual'
  if (s === 'cancelled') return 'cancelled'
  return 'other'
}

function normalizeStatus(status: string): string {
  return String(status || '').toLowerCase()
}

function contentTypeOf(v: string | null | undefined): string {
  const s = String(v || '').toLowerCase()
  if (s === 'reel' || s === 'picture' || s === 'story') return s
  return s || 'unknown'
}

function safeJson<T>(value: string | null | undefined): T | null {
  if (!value) return null
  try { return JSON.parse(value) as T } catch { return null }
}

export async function getAnalyticsOverview(filters: AnalyticsFilters = {}) {
  const db = getDb()
  const range = resolveAnalyticsRange(filters)
  const q = (filters.q || '').trim().toLowerCase()
  const rawAccountId = filters.accountId && filters.accountId !== 'all' ? filters.accountId : undefined
  const rawPageId = filters.pageId && filters.pageId !== 'all' ? filters.pageId : undefined
  const rawTaskId = filters.taskId && filters.taskId !== 'all' ? filters.taskId : undefined
  const rawContentType = filters.contentType && filters.contentType !== 'all' ? filters.contentType : undefined
  const contentTypeFilter = rawContentType
  const accountId = rawAccountId
  const pageId = rawPageId
  const taskId = rawTaskId

  const historyWhere: any = { publishedAt: { gte: range.sinceUtc, lt: range.untilUtcExclusive } }
  if (contentTypeFilter) historyWhere.contentType = contentTypeFilter
  if (pageId) historyWhere.pageId = pageId
  if (accountId) historyWhere.page = { accountId }
  if (q) {
    historyWhere.OR = [
      { caption: { contains: filters.q } },
      { postId: { contains: filters.q } },
      { errorMessage: { contains: filters.q } },
      { page: { pageName: { contains: filters.q } } },
      { page: { account: { accountName: { contains: filters.q } } } }
    ]
  }

  const [history, jobs, accounts, pages, tasks, executions, notifications, snapshots, syncStates] = await Promise.all([
    db.publishingHistory.findMany({
      where: historyWhere,
      include: {
        page: { include: { account: { select: { id: true, accountName: true } } } },
        media: { select: { id: true, filename: true, mediaType: true } },
        jobItem: { select: { id: true, jobId: true, status: true } }
      },
      orderBy: { publishedAt: 'desc' }
    }),
    db.publishJob.findMany({
      where: {
        createdAt: { gte: range.sinceUtc, lt: range.untilUtcExclusive },
        ...(contentTypeFilter ? { contentType: contentTypeFilter } : {}),
        ...(accountId ? { accountId } : {}),
        ...(pageId ? { items: { some: { pageId } } } : {}),
        ...(q ? { OR: [{ caption: { contains: filters.q } }, { lastError: { contains: filters.q } }, { account: { accountName: { contains: filters.q } } }] } : {})
      },
      include: {
        account: { select: { id: true, accountName: true } },
        items: { include: { page: { select: { id: true, pageName: true, pageId: true, accountId: true } } } },
        media: { include: { media: { select: { id: true, filename: true, mediaType: true } } }, orderBy: { sortOrder: 'asc' } }
      },
      orderBy: { createdAt: 'desc' }
    }),
    db.facebookAccount.findMany({ select: { id: true, accountName: true, connectionStatus: true }, orderBy: { accountName: 'asc' } }),
    db.facebookPage.findMany({
      where: accountId ? { accountId } : undefined,
      select: { id: true, pageId: true, pageName: true, accountId: true, connectionStatus: true, account: { select: { accountName: true } } },
      orderBy: { pageName: 'asc' }
    }),
    db.automationTask.findMany({
      where: accountId ? { accountId } : undefined,
      select: { id: true, name: true, status: true, contentType: true, accountId: true },
      orderBy: { createdAt: 'desc' }
    }),
    db.automationTaskExecution.findMany({
      where: {
        scheduledFor: { gte: range.sinceUtc, lt: range.untilUtcExclusive },
        ...(taskId ? { taskId } : {}),
        ...(accountId ? { accountId } : {}),
        ...(pageId ? { AND: [{ OR: [{ pageId }, { publishJob: { items: { some: { pageId } } } }] }] } : {}),
        ...(contentTypeFilter ? { contentType: contentTypeFilter } : {}),
        ...(q ? { OR: [{ error: { contains: filters.q } }, { task: { name: { contains: filters.q } } }] } : {})
      },
      include: {
        task: { select: { id: true, name: true, contentType: true, status: true } },
        publishJob: { select: { id: true, status: true, contentType: true } }
      },
      orderBy: { scheduledFor: 'desc' }
    }),
    db.automationNotification.count({ where: { createdAt: { gte: range.sinceUtc, lt: range.untilUtcExclusive }, ...(taskId ? { taskId } : {}) } }),
    db.pageInsightSnapshot.findMany({
      where: {
        sinceDate: range.sinceDate,
        untilDate: range.untilDate,
        ...(accountId ? { accountId } : {}),
        ...(pageId ? { pageId } : {})
      },
      include: {
        page: { select: { id: true, pageName: true, pageId: true, account: { select: { id: true, accountName: true } } } }
      },
      orderBy: [{ page: { pageName: 'asc' } }, { metric: 'asc' }]
    }),
    db.analyticsSyncState.findMany({
      where: {
        sinceDate: range.sinceDate,
        untilDate: range.untilDate,
        ...(pageId ? { OR: [{ scopeType: 'page', scopeId: pageId }, { scopeType: 'global' }, { scopeType: 'account', scopeId: accountId || undefined }] } : {}),
      },
      orderBy: { updatedAt: 'desc' }
    })
  ])

  // --- publishing totals (local real data) ---
  const totals = {
    published: history.filter((h) => statusGroup(h.status) === 'published').length,
    failed: history.filter((h) => statusGroup(h.status) === 'failed').length,
    manual: history.filter((h) => statusGroup(h.status) === 'manual').length,
    cancelled: jobs.filter((j) => normalizeStatus(j.status) === 'cancelled').length,
    scheduled: jobs.filter((j) => ['scheduled', 'ready'].includes(normalizeStatus(j.status))).length,
    totalJobs: jobs.length,
    totalHistory: history.length,
    successRate: null as number | null
  }
  const denom = totals.published + totals.failed
  totals.successRate = denom > 0 ? Number(((totals.published / denom) * 100).toFixed(1)) : null

  // --- per-day series ---
  const dayMap = new Map<string, any>()
  for (const day of rangeDays(range)) {
    dayMap.set(day, { date: day, published: 0, failed: 0, manual: 0, scheduled: 0, cancelled: 0 })
  }
  for (const h of history as any[]) {
    const day = dayBucket(new Date(h.publishedAt), range.timezone)
    const row = dayMap.get(day) || { date: day, published: 0, failed: 0, manual: 0, scheduled: 0, cancelled: 0 }
    const g = statusGroup(h.status)
    if (g === 'published') row.published += 1
    else if (g === 'failed') row.failed += 1
    else if (g === 'manual') row.manual += 1
    dayMap.set(day, row)
  }
  for (const j of jobs as any[]) {
    const day = dayBucket(new Date(j.createdAt), range.timezone)
    const row = dayMap.get(day) || { date: day, published: 0, failed: 0, manual: 0, scheduled: 0, cancelled: 0 }
    const s = normalizeStatus(j.status)
    if (s === 'cancelled') row.cancelled += 1
    if (s === 'scheduled' || s === 'ready') row.scheduled += 1
    dayMap.set(day, row)
  }
  const byDay = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date))

  // --- content type breakdown ---
  const typeMap = new Map<string, any>()
  for (const t of ['reel', 'picture', 'story']) typeMap.set(t, { contentType: t, published: 0, failed: 0, manual: 0, scheduled: 0, cancelled: 0 })
  for (const h of history as any[]) {
    const t = contentTypeOf(h.contentType)
    const row = typeMap.get(t) || { contentType: t, published: 0, failed: 0, manual: 0, scheduled: 0, cancelled: 0 }
    const g = statusGroup(h.status)
    if (g === 'published') row.published += 1
    else if (g === 'failed') row.failed += 1
    else if (g === 'manual') row.manual += 1
    typeMap.set(t, row)
  }
  for (const j of jobs as any[]) {
    const t = contentTypeOf(j.contentType)
    const row = typeMap.get(t) || { contentType: t, published: 0, failed: 0, manual: 0, scheduled: 0, cancelled: 0 }
    const s = normalizeStatus(j.status)
    if (s === 'scheduled' || s === 'ready') row.scheduled += 1
    if (s === 'cancelled') row.cancelled += 1
    typeMap.set(t, row)
  }
  const byContentType = Array.from(typeMap.values())

  // --- account performance ---
  const accountMap = new Map<string, any>()
  for (const a of accounts as any[]) {
    accountMap.set(a.id, { accountId: a.id, accountName: a.accountName, connectionStatus: a.connectionStatus, published: 0, failed: 0, manual: 0, cancelled: 0, scheduled: 0, lastPublishedAt: null as string | null })
  }
  for (const h of history as any[]) {
    const id = h.page?.account?.id
    if (!id) continue
    const row = accountMap.get(id) || { accountId: id, accountName: h.page?.account?.accountName || id, connectionStatus: 'unknown', published: 0, failed: 0, manual: 0, cancelled: 0, scheduled: 0, lastPublishedAt: null }
    const g = statusGroup(h.status)
    if (g === 'published') {
      row.published += 1
      const ts = new Date(h.publishedAt).toISOString()
      if (!row.lastPublishedAt || ts > row.lastPublishedAt) row.lastPublishedAt = ts
    } else if (g === 'failed') row.failed += 1
    else if (g === 'manual') row.manual += 1
    accountMap.set(id, row)
  }
  for (const j of jobs as any[]) {
    const id = j.accountId
    if (!id) continue
    const row = accountMap.get(id) || { accountId: id, accountName: j.account?.accountName || id, connectionStatus: 'unknown', published: 0, failed: 0, manual: 0, cancelled: 0, scheduled: 0, lastPublishedAt: null }
    const s = normalizeStatus(j.status)
    if (s === 'scheduled' || s === 'ready') row.scheduled += 1
    if (s === 'cancelled') row.cancelled += 1
    accountMap.set(id, row)
  }
  const accountPerformance = Array.from(accountMap.values())
    .filter((r) => !accountId || r.accountId === accountId)
    .map((r) => ({ ...r, successRate: (r.published + r.failed) > 0 ? Number(((r.published / (r.published + r.failed)) * 100).toFixed(1)) : null }))
    .sort((a: any, b: any) => (b.published - a.published) || (b.failed - a.failed) || a.accountName.localeCompare(b.accountName))

  // --- page performance ---
  const pageMap = new Map<string, any>()
  for (const p of pages as any[]) {
    pageMap.set(p.id, {
      pageRowId: p.id,
      pageId: p.pageId,
      pageName: p.pageName,
      accountId: p.accountId,
      accountName: p.account?.accountName || '',
      connectionStatus: p.connectionStatus,
      published: 0, failed: 0, manual: 0, cancelled: 0, scheduled: 0,
      lastPublishedAt: null as string | null,
      lastError: null as string | null
    })
  }
  for (const h of history as any[]) {
    const id = h.pageId
    const row = pageMap.get(id) || {
      pageRowId: id, pageId: h.page?.pageId || id, pageName: h.page?.pageName || id,
      accountId: h.page?.account?.id || '', accountName: h.page?.account?.accountName || '',
      connectionStatus: 'unknown', published: 0, failed: 0, manual: 0, cancelled: 0, scheduled: 0, lastPublishedAt: null, lastError: null
    }
    const g = statusGroup(h.status)
    if (g === 'published') {
      row.published += 1
      const ts = new Date(h.publishedAt).toISOString()
      if (!row.lastPublishedAt || ts > row.lastPublishedAt) row.lastPublishedAt = ts
    } else if (g === 'failed') {
      row.failed += 1
      row.lastError = h.errorMessage || row.lastError
    } else if (g === 'manual') row.manual += 1
    pageMap.set(id, row)
  }
  // scheduled/cancelled counts from jobs per page
  for (const j of jobs as any[]) {
    for (const item of j.items || []) {
      const row = pageMap.get(item.pageId)
      if (!row) continue
      const s = normalizeStatus(j.status)
      if (s === 'scheduled' || s === 'ready') row.scheduled += 1
      if (s === 'cancelled') row.cancelled += 1
      if (normalizeStatus(item.status) === 'failed' && item.errorMessage) row.lastError = item.errorMessage
    }
  }
  let pagePerformance = Array.from(pageMap.values()).map((r) => ({
    ...r,
    successRate: (r.published + r.failed) > 0 ? Number(((r.published / (r.published + r.failed)) * 100).toFixed(1)) : null
  }))
  if (q) pagePerformance = pagePerformance.filter((p) => `${p.pageName} ${p.accountName} ${p.lastError || ''}`.toLowerCase().includes(q))
  pagePerformance.sort((a, b) => (b.published - a.published) || (b.failed - a.failed) || a.pageName.localeCompare(b.pageName))

  // --- content performance (per post/media) ---
  const contentRows = history.map((h) => ({
    id: h.id,
    publishedAt: new Date(h.publishedAt).toISOString(),
    contentType: contentTypeOf(h.contentType),
    status: String(h.status || ''),
    caption: h.caption || '',
    postId: h.postId || null,
    postUrl: h.postUrl || null,
    errorMessage: h.errorMessage || null,
    pageRowId: h.pageId,
    pageName: h.page?.pageName || '',
    accountId: h.page?.account?.id || '',
    accountName: h.page?.account?.accountName || '',
    mediaId: h.mediaId || null,
    mediaName: h.media?.filename || null,
    mediaType: h.media?.mediaType || null,
    source: h.source || 'manual_publish',
    jobId: h.jobItem?.jobId || null
  }))
  const sort = filters.sort || 'published_desc'
  contentRows.sort((a, b) => {
    if (sort === 'published_asc') return a.publishedAt.localeCompare(b.publishedAt)
    if (sort === 'page_asc') return a.pageName.localeCompare(b.pageName) || b.publishedAt.localeCompare(a.publishedAt)
    if (sort === 'status_asc') return a.status.localeCompare(b.status) || b.publishedAt.localeCompare(a.publishedAt)
    return b.publishedAt.localeCompare(a.publishedAt)
  })

  // --- automation analytics ---
  const taskAgg = new Map<string, any>()
  for (const t of tasks as any[]) {
    taskAgg.set(t.id, { taskId: t.id, name: t.name, status: t.status, contentType: t.contentType, runs: 0, published: 0, failed: 0, requiresManualAction: 0, approvals: 0, lastRunAt: null as string | null })
  }
  for (const ex of executions as any[]) {
    const row = taskAgg.get(ex.taskId) || { taskId: ex.taskId, name: ex.task?.name || ex.taskId, status: ex.task?.status || 'unknown', contentType: ex.task?.contentType || ex.contentType, runs: 0, published: 0, failed: 0, requiresManualAction: 0, approvals: 0, lastRunAt: null }
    row.runs += 1
    const st = String(ex.status || '').toLowerCase()
    if (st === 'published' || ex.publishJob?.status === 'Published') row.published += 1
    if (st === 'failed') row.failed += 1
    if (st === 'requires_manual_action') row.requiresManualAction += 1
    if (st === 'pending_approval' || st === 'approved' || st === 'rejected' || ex.approvalStatus === 'pending') row.approvals += 1
    const ts = new Date(ex.scheduledFor).toISOString()
    if (!row.lastRunAt || ts > row.lastRunAt) row.lastRunAt = ts
    taskAgg.set(ex.taskId, row)
  }
  let automationTaskPerformance = Array.from(taskAgg.values())
  if (taskId) automationTaskPerformance = automationTaskPerformance.filter((t) => t.taskId === taskId)
  if (q) automationTaskPerformance = automationTaskPerformance.filter((t) => t.name.toLowerCase().includes(q))
  automationTaskPerformance.sort((a, b) => (b.runs - a.runs) || a.name.localeCompare(b.name))

  const automationTotals = {
    runs: executions.length,
    published: executions.filter((e) => String(e.status).toLowerCase() === 'published' || e.publishJob?.status === 'Published').length,
    failed: executions.filter((e) => String(e.status).toLowerCase() === 'failed').length,
    requiresManualAction: executions.filter((e) => String(e.status).toLowerCase() === 'requires_manual_action').length,
    approvals: executions.filter((e) => ['pending_approval', 'approved', 'rejected'].includes(String(e.status).toLowerCase())).length,
    notifications: notifications
  }

  // --- Meta insights assembly (never fabricate) ---
  const snapshotByPage = new Map<string, any[]>()
  for (const s of snapshots as any[]) {
    const arr = snapshotByPage.get(s.pageId) || []
    arr.push(s)
    snapshotByPage.set(s.pageId, arr)
  }
  const latestSyncByPage = new Map<string, any>()
  for (const st of syncStates as any[]) {
    if (st.scopeType === 'page' && st.scopeId && !latestSyncByPage.has(st.scopeId)) latestSyncByPage.set(st.scopeId, st)
  }
  const pageInsights = pagePerformance.map((p) => {
    const rows = (snapshotByPage.get(p.pageRowId) || []) as any[]
    const byMetric: Record<string, any> = {}
    for (const def of PAGE_METRICS) {
      const snap = rows.find((r: any) => r.metric === def.key && r.period === def.period)
      byMetric[def.key] = snap ? {
        metric: def.key,
        label: def.label,
        period: def.period,
        status: snap.status,
        value: snap.value === null || snap.value === undefined ? null : Number(snap.value),
        note: snap.note || null,
        syncedAt: snap.syncedAt ? new Date(snap.syncedAt).toISOString() : null,
        source: 'meta_insights'
      } : {
        metric: def.key,
        label: def.label,
        period: def.period,
        status: 'not_synced',
        value: null,
        note: 'Not synced for this range yet.',
        syncedAt: null,
        source: 'meta_insights'
      }
    }
    const sync = latestSyncByPage.get(p.pageRowId)
    return {
      pageRowId: p.pageRowId,
      pageId: p.pageId,
      pageName: p.pageName,
      accountId: p.accountId,
      accountName: p.accountName,
      lastSyncedAt: sync?.lastSyncedAt ? new Date(sync.lastSyncedAt).toISOString() : (rows.find((r: any) => r.syncedAt)?.syncedAt ? new Date(rows.find((r: any) => r.syncedAt).syncedAt).toISOString() : null),
      syncStatus: sync?.status || (rows.length ? 'partial' : 'never'),
      syncError: sync?.lastError || null,
      metrics: byMetric
    }
  })

  const metricCatalog = PAGE_METRICS.map((m) => ({
    key: m.key,
    label: m.label,
    period: m.period,
    description: m.description,
    source: 'meta_insights'
  }))

  // overall sync info
  const globalSync = syncStates.find((s: any) => s.scopeType === 'global' || (accountId && s.scopeType === 'account' && s.scopeId === accountId) || (pageId && s.scopeType === 'page' && s.scopeId === pageId)) || syncStates[0] || null

  return {
    generatedAt: new Date().toISOString(),
    range,
    filters: {
      range: range.preset,
      from: range.sinceDate,
      to: range.untilDate,
      timezone: range.timezone,
      accountId: accountId || null,
      pageId: pageId || null,
      contentType: contentTypeFilter || null,
      taskId: taskId || null,
      q: filters.q || '',
      sort
    },
    totals,
    byDay,
    byContentType,
    accountPerformance,
    pagePerformance,
    contentPerformance: contentRows,
    automationTotals,
    automationTaskPerformance,
    pageInsights,
    metricCatalog,
    sync: {
      lastSyncedAt: globalSync?.lastSyncedAt ? new Date(globalSync.lastSyncedAt).toISOString() : (pageInsights.map((p: any) => p.lastSyncedAt).filter(Boolean).sort().reverse()[0] || null),
      status: globalSync?.status || (pageInsights.some((p: any) => p.syncStatus !== 'never') ? 'partial' : 'never'),
      lastError: globalSync?.lastError || null
    },
    notes: [
      'Local publishing and automation metrics come from SuperReel SQLite records and real publish outcomes.',
      'Meta Page metrics come from official Meta Graph Insights only when synced for the selected range.',
      'A value of 0 means the source reported zero. null or unavailable means the metric was not available, not synced, or not permitted.'
    ]
  }
}

function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return ''
  const s = typeof value === 'string' ? value : JSON.stringify(value)
  if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"'
  return s
}

function toCsv(rows: Record<string, unknown>[], columns: string[]): string {
  const header = columns.map(csvEscape).join(',')
  const lines = rows.map((r) => columns.map((c) => csvEscape((r as any)[c])).join(','))
  return [header, ...lines].join('\n')
}

export async function buildAnalyticsExport(filters: AnalyticsFilters = {}, format: 'csv' | 'json' = 'csv') {
  const overview = await getAnalyticsOverview(filters)
  const metaRows: any[] = []
  for (const page of overview.pageInsights) {
    for (const metric of overview.metricCatalog) {
      const m = page.metrics[metric.key]
      metaRows.push({
        pageName: page.pageName,
        accountName: page.accountName,
        metric: metric.key,
        metricLabel: metric.label,
        period: metric.period,
        status: m?.status || 'not_synced',
        value: m?.value ?? '',
        note: m?.note || '',
        syncedAt: m?.syncedAt || '',
        range: `${overview.range.sinceDate}..${overview.range.untilDate}`,
        timezone: overview.range.timezone
      })
    }
  }

  const summaryRows = [{
    generatedAt: overview.generatedAt,
    rangePreset: overview.range.preset,
    sinceDate: overview.range.sinceDate,
    untilDate: overview.range.untilDate,
    timezone: overview.range.timezone,
    accountFilter: overview.filters.accountId || 'all',
    pageFilter: overview.filters.pageId || 'all',
    contentTypeFilter: overview.filters.contentType || 'all',
    taskFilter: overview.filters.taskId || 'all',
    search: overview.filters.q || '',
    published: overview.totals.published,
    failed: overview.totals.failed,
    manual: overview.totals.manual,
    cancelled: overview.totals.cancelled,
    scheduled: overview.totals.scheduled,
    successRatePercent: overview.totals.successRate ?? '',
    automationRuns: overview.automationTotals.runs,
    automationPublished: overview.automationTotals.published,
    automationFailed: overview.automationTotals.failed,
    automationManual: overview.automationTotals.requiresManualAction,
    metaSyncStatus: overview.sync.status,
    metaLastSyncedAt: overview.sync.lastSyncedAt || ''
  }]

  if (format === 'json') {
    return { filename: `superreel-analytics-${overview.range.sinceDate}-to-${overview.range.untilDate}.json`, mimeType: 'application/json', body: JSON.stringify(overview, null, 2) }
  }

  // CSV: multi-section document
  const sections: string[] = []
  sections.push('# SuperReel Analytics Export')
  sections.push(toCsv(summaryRows, Object.keys(summaryRows[0])))
  sections.push('')
  sections.push('# Publishing By Day (Local)')
  sections.push(toCsv(overview.byDay, ['date', 'published', 'failed', 'manual', 'scheduled', 'cancelled']))
  sections.push('')
  sections.push('# Publishing By Content Type (Local)')
  sections.push(toCsv(overview.byContentType, ['contentType', 'published', 'failed', 'manual', 'scheduled', 'cancelled']))
  sections.push('')
  sections.push('# Account Performance (Local)')
  sections.push(toCsv(overview.accountPerformance, ['accountName', 'connectionStatus', 'published', 'failed', 'manual', 'scheduled', 'cancelled', 'successRate', 'lastPublishedAt']))
  sections.push('')
  sections.push('# Page Performance (Local)')
  sections.push(toCsv(overview.pagePerformance, ['pageName', 'accountName', 'connectionStatus', 'published', 'failed', 'manual', 'scheduled', 'cancelled', 'successRate', 'lastPublishedAt', 'lastError']))
  sections.push('')
  sections.push('# Automation Task Performance (Local)')
  sections.push(toCsv(overview.automationTaskPerformance, ['name', 'status', 'contentType', 'runs', 'published', 'failed', 'requiresManualAction', 'approvals', 'lastRunAt']))
  sections.push('')
  sections.push('# Meta Page Insights (Official Meta Graph; unavailable when not synced/permitted)')
  sections.push(toCsv(metaRows, ['pageName', 'accountName', 'metric', 'metricLabel', 'period', 'status', 'value', 'note', 'syncedAt', 'range', 'timezone']))
  sections.push('')
  sections.push('# Content Performance (Local)')
  sections.push(toCsv(overview.contentPerformance, ['publishedAt', 'contentType', 'status', 'pageName', 'accountName', 'mediaName', 'postId', 'postUrl', 'source', 'errorMessage', 'caption']))
  sections.push('')
  sections.push('# Notes')
  sections.push(toCsv(overview.notes.map((n: string) => ({ note: n })), ['note']))

  return {
    filename: `superreel-analytics-${overview.range.sinceDate}-to-${overview.range.untilDate}.csv`,
    mimeType: 'text/csv; charset=utf-8',
    body: sections.join('\n')
  }
}
