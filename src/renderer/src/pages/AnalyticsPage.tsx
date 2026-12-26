import { useEffect, useMemo, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import type { LayoutContext } from '@/components/layout/AppLayout'
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Download, RefreshCw, Search, AlertTriangle } from 'lucide-react'
import { api } from '@/lib/api'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/field'
import { Badge } from '@/components/ui/badge'
import { EmptyState } from '@/components/EmptyState'
import { Notice, type NoticeTone } from '@/components/ui/notice'
import { PageHeader } from '@/components/PageHeader'
import { useLatest } from '@/hooks/useLatest'
import { formatDateTime, formatNumber, statusLabel, statusTone } from '@/lib/utils'

type Filters = {
  range: string
  from: string
  to: string
  accountId: string
  pageId: string
  contentType: string
  taskId: string
  q: string
  sort: string
}

const DEFAULT: Filters = { range: 'last_30d', from: '', to: '', accountId: 'all', pageId: 'all', contentType: 'all', taskId: 'all', q: '', sort: 'published_desc' }

// Line style repeats what colour says, for people who cannot tell the colours apart.
const SERIES = [
  { key: 'published', name: 'Published', color: 'hsl(var(--chart-published))', dash: undefined },
  { key: 'failed', name: 'Failed', color: 'hsl(var(--chart-failed))', dash: '6 3' },
  { key: 'manual', name: 'Manual', color: 'hsl(var(--chart-manual))', dash: '2 3' }
]
const TICK = { fontSize: 11, fill: 'hsl(var(--muted-foreground))' }
const AXIS = { stroke: 'hsl(var(--border))' }
const TOOLTIP = {
  contentStyle: { background: 'hsl(var(--popover))', border: '1px solid hsl(var(--border))', borderRadius: 8, fontSize: 12 },
  labelStyle: { color: 'hsl(var(--popover-foreground))', fontWeight: 600 },
  itemStyle: { color: 'hsl(var(--popover-foreground))' }
}
const legendText = (value: string) => <span style={{ color: 'hsl(var(--foreground))', fontSize: 12 }}>{value}</span>

function displayValue(v: any) {
  if (v === null || v === undefined || v === '') return 'N/A'
  if (typeof v === 'number') return formatNumber(v)
  return String(v)
}

function metricTone(status: string) {
  if (status === 'ok') return 'success' as const
  if (status === 'not_synced') return 'muted' as const
  if (status === 'no_permission' || status === 'unsupported' || status === 'unavailable') return 'warning' as const
  if (status === 'error') return 'danger' as const
  return 'muted' as const
}

export default function AnalyticsPage() {
  const [filters, setFilters] = useState<Filters>(DEFAULT)
  const [applied, setApplied] = useState<Filters>(DEFAULT)
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ tone: NoticeTone; text: string } | null>(null)
  const { refreshKey, setRefreshing } = useOutletContext<LayoutContext>()
  const latest = useLatest()

  async function load(f: Filters) {
    const isLatest = latest()
    setLoading(true)
    setRefreshing(true)
    try {
      const params: any = { ...f }
      if (f.range !== 'custom') { delete params.from; delete params.to }
      const res = await api.analyticsOverview(params)
      if (!isLatest()) return
      setData(res)
    } catch (e: any) {
      if (isLatest()) setError(e.message || 'Failed to load analytics')
    } finally {
      if (isLatest()) { setLoading(false); setRefreshing(false) }
    }
  }

  useEffect(() => { load(applied) }, [applied, refreshKey]) // eslint-disable-line

  const accounts = useMemo(() => data?.accountPerformance || [], [data])
  const pages = useMemo(() => (data?.pagePerformance || []).filter((p: any) => applied.accountId === 'all' || p.accountId === applied.accountId), [data, applied.accountId])
  const tasks = useMemo(() => data?.automationTaskPerformance || [], [data])

  async function syncNow() {
    setSyncing(true)
    setNotice(null)
    setError(null)
    try {
      const params: any = { range: applied.range, from: applied.from, to: applied.to, accountId: applied.accountId, pageId: applied.pageId }
      if (applied.range !== 'custom') { delete params.from; delete params.to }
      const result = await api.analyticsSync(params)
      const totals = result?.totals || {}
      setNotice({
        tone: totals.errors ? 'warning' : 'success',
        text: `Meta insights sync finished (${result?.status || 'unknown'}). Pages: ${totals.pages ?? 0}, ok: ${totals.ok ?? 0}, unavailable: ${totals.unavailable ?? 0}, errors: ${totals.errors ?? 0}.`
      })
      await load(applied)
    } catch (e: any) {
      setError(e.message || 'Meta insights sync failed')
    } finally {
      setSyncing(false)
    }
  }

  async function exportCsv() {
    const params: any = { ...applied, format: 'csv' }
    if (applied.range !== 'custom') { delete params.from; delete params.to }
    window.open(await api.analyticsExportUrl(params), '_blank')
  }

  async function exportJson() {
    const params: any = { ...applied, format: 'json' }
    if (applied.range !== 'custom') { delete params.from; delete params.to }
    window.open(await api.analyticsExportUrl(params), '_blank')
  }

  async function exportPdf() {
    setError(null)
    setNotice(null)
    const root = document.documentElement
    const wasDark = root.classList.contains('dark')
    root.classList.remove('dark') // Paper is white.
    try {
      if (!window.desktop?.savePdf) { window.print(); return }
      const saved = await window.desktop.savePdf(`superreel-analytics-${new Date().toISOString().slice(0, 10)}.pdf`)
      if (saved.ok) setNotice({ tone: 'success', text: `PDF saved to ${saved.path}` })
      else if (!saved.canceled) setError(saved.error || 'Could not save the PDF.')
    } catch (e: any) {
      setError(e.message || 'Could not save the PDF.')
    } finally {
      if (wasDark) root.classList.add('dark')
    }
  }

  const t = data?.totals || {}
  const byDay = data?.byDay || []
  const byType = data?.byContentType || []
  const sync = data?.sync || {}

  return (
    <div className="space-y-6" data-testid="analytics-page">
      <PageHeader title="Analytics & Reporting" subtitle="Local publishing data is always real. Meta Page insights are shown only when officially synced and available.">
        <Button variant="outline" onClick={() => load(applied)} disabled={loading} data-testid="analytics-refresh"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Refresh</Button>
        <Button variant="outline" onClick={syncNow} disabled={syncing} data-testid="analytics-sync-meta"><RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />{syncing ? 'Syncing Meta…' : 'Sync Meta insights'}</Button>
        <Button variant="outline" onClick={exportCsv} data-testid="analytics-export-csv"><Download className="h-4 w-4" />Export CSV</Button>
        <Button variant="outline" onClick={exportPdf} disabled={!data} data-testid="analytics-export-pdf"><Download className="h-4 w-4" />Export PDF</Button>
        <Button variant="outline" onClick={exportJson} data-testid="analytics-export-json"><Download className="h-4 w-4" />Export JSON</Button>
      </PageHeader>

      {error && <Notice tone="danger" className="no-print" data-testid="analytics-error" onDismiss={() => setError(null)}>{error}</Notice>}
      {notice && <Notice tone={notice.tone} className="no-print" data-testid="analytics-notice" onDismiss={() => setNotice(null)}>{notice.text}</Notice>}
      {data && <p className="hidden text-sm print:block">Range: {data.range?.label || applied.range}. Made {formatDateTime(data.generatedAt)}.</p>}

      <Card className="no-print">
        <CardHeader>
          <CardTitle>Filters</CardTitle>
          <CardDescription>All charts and tables use the selected range in Asia/Phnom_Penh by default. Zero means a real zero; N/A means unavailable/not synced.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
          <label className="text-sm"><span className="text-muted-foreground">Date range</span>
            <Select className="mt-1" data-testid="analytics-range" value={filters.range} onChange={(e) => setFilters({ ...filters, range: e.target.value })}>
              <option value="today">Today</option>
              <option value="last_7d">Last 7 days</option>
              <option value="last_30d">Last 30 days</option>
              <option value="last_90d">Last 90 days</option>
              <option value="this_month">This month</option>
              <option value="previous_month">Previous month</option>
              <option value="custom">Custom</option>
            </Select>
          </label>
          <label className="text-sm"><span className="text-muted-foreground">From</span><Input data-testid="analytics-from" className="mt-1" type="date" value={filters.from} onChange={(e)=>setFilters({ ...filters, from: e.target.value })} disabled={filters.range !== 'custom'} /></label>
          <label className="text-sm"><span className="text-muted-foreground">To</span><Input data-testid="analytics-to" className="mt-1" type="date" value={filters.to} onChange={(e)=>setFilters({ ...filters, to: e.target.value })} disabled={filters.range !== 'custom'} /></label>
          <label className="text-sm"><span className="text-muted-foreground">Account</span>
            <Select className="mt-1" data-testid="analytics-account" value={filters.accountId} onChange={(e)=>setFilters({ ...filters, accountId: e.target.value, pageId: 'all' })}>
              <option value="all">All accounts</option>
              {accounts.map((a: any) => <option key={a.accountId} value={a.accountId}>{a.accountName}</option>)}
            </Select>
          </label>
          <label className="text-sm"><span className="text-muted-foreground">Page</span>
            <Select className="mt-1" data-testid="analytics-page" value={filters.pageId} onChange={(e)=>setFilters({ ...filters, pageId: e.target.value })}>
              <option value="all">All pages</option>
              {pages.map((p: any) => <option key={p.pageRowId} value={p.pageRowId}>{p.pageName}</option>)}
            </Select>
          </label>
          <label className="text-sm"><span className="text-muted-foreground">Content type</span>
            <Select className="mt-1" data-testid="analytics-content-type" value={filters.contentType} onChange={(e)=>setFilters({ ...filters, contentType: e.target.value })}>
              <option value="all">All types</option>
              <option value="reel">Reel</option>
              <option value="picture">Picture</option>
              <option value="story">Story</option>
            </Select>
          </label>
          <label className="text-sm"><span className="text-muted-foreground">Automation task</span>
            <Select className="mt-1" data-testid="analytics-task" value={filters.taskId} onChange={(e)=>setFilters({ ...filters, taskId: e.target.value })}>
              <option value="all">All tasks</option>
              {tasks.map((t: any) => <option key={t.taskId} value={t.taskId}>{t.name}</option>)}
            </Select>
          </label>
          <label className="text-sm"><span className="text-muted-foreground">Sort content</span>
            <Select className="mt-1" data-testid="analytics-sort" value={filters.sort} onChange={(e)=>setFilters({ ...filters, sort: e.target.value })}>
              <option value="published_desc">Newest publish</option>
              <option value="published_asc">Oldest publish</option>
              <option value="page_asc">Page name</option>
              <option value="status_asc">Status</option>
            </Select>
          </label>
          <div className="text-sm xl:col-span-2">
            <span className="text-muted-foreground">Search content/pages/errors</span>
            <div className="relative mt-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input data-testid="analytics-q" className="pl-9" value={filters.q} onChange={(e)=>setFilters({ ...filters, q: e.target.value })} placeholder="Caption, page, account, error, post id..." />
            </div>
          </div>
          <div className="flex items-end gap-2">
            <Button data-testid="analytics-apply" onClick={() => setApplied(filters)}>Apply</Button>
            <Button variant="outline" onClick={() => { setFilters(DEFAULT); setApplied(DEFAULT) }}>Reset</Button>
          </div>
          <div className="flex items-end text-xs text-muted-foreground">
            <span data-testid="analytics-sync-status">Meta sync: <Badge tone={metricTone(sync.status || 'never')}>{statusLabel(sync.status || 'never')}</Badge>{' '}Last synced: {sync.lastSyncedAt ? formatDateTime(sync.lastSyncedAt) : 'Never'}</span>
          </div>
        </CardContent>
      </Card>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
        <Stat title="Published" value={t.published} tone="success" subtitle="Real published history" />
        <Stat title="Failed" value={t.failed} tone="danger" subtitle="Real failed publishes" />
        <Stat title="Manual / Story" value={t.manual} tone="warning" subtitle="Manual or requires action" />
        <Stat title="Scheduled" value={t.scheduled} tone="primary" subtitle="Ready/scheduled jobs" />
        <Stat title="Cancelled" value={t.cancelled} tone="muted" subtitle="Cancelled jobs" />
        <Stat title="Success rate" value={t.successRate === null || t.successRate === undefined ? 'N/A' : `${t.successRate}%`} tone="muted" subtitle="Published / (published+failed)" />
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="print-block">
          <CardHeader><CardTitle>Publishing outcomes over time</CardTitle><CardDescription>Local publish history grouped by day in the selected range.</CardDescription></CardHeader>
          <CardContent className="h-80" data-testid="analytics-chart-outcomes">
            {byDay.length === 0 ? <EmptyState title="No data" description="No publishing records in this range." /> : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={byDay}>
                  <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
                  <XAxis dataKey="date" tick={TICK} axisLine={AXIS} tickLine={false} />
                  <YAxis allowDecimals={false} width={32} tick={TICK} axisLine={false} tickLine={false} />
                  <Tooltip {...TOOLTIP} />
                  <Legend formatter={legendText} />
                  {SERIES.map((s) => <Line key={s.key} type="monotone" dataKey={s.key} name={s.name} stroke={s.color} strokeDasharray={s.dash} strokeWidth={2} dot={byDay.length < 3} isAnimationActive={false} />)}
                </LineChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card className="print-block">
          <CardHeader><CardTitle>Content type breakdown</CardTitle><CardDescription>Local outcomes by content type.</CardDescription></CardHeader>
          <CardContent className="h-80" data-testid="analytics-chart-types">
            {byType.length === 0 ? <EmptyState title="No data" description="No content records in this range." /> : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={byType}>
                  <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
                  <XAxis dataKey="contentType" tick={TICK} axisLine={AXIS} tickLine={false} />
                  <YAxis allowDecimals={false} width={32} tick={TICK} axisLine={false} tickLine={false} />
                  <Tooltip {...TOOLTIP} cursor={{ fill: 'hsl(var(--muted))' }} />
                  <Legend formatter={legendText} />
                  {SERIES.map((s) => <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color} maxBarSize={48} radius={[3, 3, 0, 0]} isAnimationActive={false} />)}
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="print-block">
          <CardHeader><CardTitle>Account performance</CardTitle><CardDescription>Local publish outcomes grouped by account.</CardDescription></CardHeader>
          <CardContent className="overflow-auto">
            <table className="w-full text-sm" data-testid="analytics-accounts-table">
              <thead><tr className="text-left text-muted-foreground border-b"><th className="py-2 pr-3">Account</th><th className="py-2 pr-3">Published</th><th className="py-2 pr-3">Failed</th><th className="py-2 pr-3">Manual</th><th className="py-2 pr-3">Success</th><th className="py-2">Last published</th></tr></thead>
              <tbody>
                {(data?.accountPerformance || []).map((a: any) => (
                  <tr key={a.accountId} className="border-b border-border/50">
                    <td className="py-2 pr-3"><div className="font-medium">{a.accountName}</div><div className="text-xs text-muted-foreground">{a.connectionStatus}</div></td>
                    <td className="py-2 pr-3">{formatNumber(a.published)}</td>
                    <td className="py-2 pr-3">{formatNumber(a.failed)}</td>
                    <td className="py-2 pr-3">{formatNumber(a.manual)}</td>
                    <td className="py-2 pr-3">{a.successRate === null ? 'N/A' : `${a.successRate}%`}</td>
                    <td className="py-2 text-muted-foreground">{a.lastPublishedAt ? formatDateTime(a.lastPublishedAt) : 'N/A'}</td>
                  </tr>
                ))}
                {(data?.accountPerformance || []).length === 0 && <tr><td colSpan={6} className="py-6 text-center text-muted-foreground">No account data in this range.</td></tr>}
              </tbody>
            </table>
          </CardContent>
        </Card>

        <Card className="print-block">
          <CardHeader><CardTitle>Page performance</CardTitle><CardDescription>Local publish outcomes grouped by Page. Meta metrics appear in the section below when synced.</CardDescription></CardHeader>
          <CardContent className="overflow-auto">
            <table className="w-full text-sm" data-testid="analytics-pages-table">
              <thead><tr className="text-left text-muted-foreground border-b"><th className="py-2 pr-3">Page</th><th className="py-2 pr-3">Published</th><th className="py-2 pr-3">Failed</th><th className="py-2 pr-3">Success</th><th className="py-2">Last error</th></tr></thead>
              <tbody>
                {(data?.pagePerformance || []).map((p: any) => (
                  <tr key={p.pageRowId} className="border-b border-border/50">
                    <td className="py-2 pr-3"><div className="font-medium">{p.pageName}</div><div className="text-xs text-muted-foreground">{p.accountName}</div></td>
                    <td className="py-2 pr-3">{formatNumber(p.published)}</td>
                    <td className="py-2 pr-3">{formatNumber(p.failed)}</td>
                    <td className="py-2 pr-3">{p.successRate === null ? 'N/A' : `${p.successRate}%`}</td>
                    <td className="py-2 text-xs text-muted-foreground max-w-[280px] truncate" title={p.lastError || ''}>{p.lastError || '—'}</td>
                  </tr>
                ))}
                {(data?.pagePerformance || []).length === 0 && <tr><td colSpan={5} className="py-6 text-center text-muted-foreground">No page data in this range.</td></tr>}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </div>

      <Card className="print-block">
        <CardHeader>
          <CardTitle>Meta Page Insights (official Graph API)</CardTitle>
          <CardDescription>Values are only shown after a successful sync for the selected range. Missing permissions, unsupported metrics, and unavailable values are shown explicitly; they are never treated as zero.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {(data?.pageInsights || []).length === 0 && <EmptyState title="No Pages selected" description="Connect and sync a Page, then run Meta insights sync." />}
          {(data?.pageInsights || []).map((p: any) => (
            <div key={p.pageRowId} className="rounded-lg border p-4" data-testid="analytics-insight-page">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <div className="font-medium">{p.pageName}</div>
                  <div className="text-xs text-muted-foreground">{p.accountName} • Last synced: {p.lastSyncedAt ? formatDateTime(p.lastSyncedAt) : 'Never'}</div>
                  {p.syncError && <div className="text-xs text-warning-text mt-1">{p.syncError}</div>}
                </div>
                <Badge tone={metricTone(p.syncStatus)}>{statusLabel(p.syncStatus)}</Badge>
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {(data?.metricCatalog || []).map((m: any) => {
                  const v = p.metrics?.[m.key] || { status: 'not_synced', value: null, note: 'Not synced.' }
                  return (
                    <div key={m.key} className="rounded-md border bg-background/30 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-xs text-muted-foreground">{m.label}</div>
                        <Badge tone={metricTone(v.status)}>{statusLabel(v.status)}</Badge>
                      </div>
                      <div className="mt-1 text-lg font-semibold" data-testid={`metric-${m.key}`}>{displayValue(v.value)}</div>
                      <div className="mt-1 text-[11px] text-muted-foreground">{v.note || m.description}</div>
                    </div>
                  )
                })}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="print-block">
          <CardHeader><CardTitle>Automation analytics</CardTitle><CardDescription>Local automation execution outcomes in the selected range.</CardDescription></CardHeader>
          <CardContent>
            <div className="grid gap-3 sm:grid-cols-3 mb-4">
              <MiniStat label="Runs" value={data?.automationTotals?.runs ?? 0} />
              <MiniStat label="Published" value={data?.automationTotals?.published ?? 0} />
              <MiniStat label="Failed" value={data?.automationTotals?.failed ?? 0} />
              <MiniStat label="Manual action" value={data?.automationTotals?.requiresManualAction ?? 0} />
              <MiniStat label="Approvals" value={data?.automationTotals?.approvals ?? 0} />
              <MiniStat label="Notifications" value={data?.automationTotals?.notifications ?? 0} />
            </div>
            <div className="overflow-auto">
              <table className="w-full text-sm" data-testid="analytics-automation-table">
                <thead><tr className="text-left text-muted-foreground border-b"><th className="py-2 pr-3">Task</th><th className="py-2 pr-3">Runs</th><th className="py-2 pr-3">Published</th><th className="py-2 pr-3">Failed</th><th className="py-2 pr-3">Manual</th><th className="py-2">Last run</th></tr></thead>
                <tbody>
                  {(data?.automationTaskPerformance || []).map((t: any) => (
                    <tr key={t.taskId} className="border-b border-border/50">
                      <td className="py-2 pr-3"><div className="font-medium">{t.name}</div><div className="text-xs text-muted-foreground">{t.contentType} • {t.status}</div></td>
                      <td className="py-2 pr-3">{formatNumber(t.runs)}</td>
                      <td className="py-2 pr-3">{formatNumber(t.published)}</td>
                      <td className="py-2 pr-3">{formatNumber(t.failed)}</td>
                      <td className="py-2 pr-3">{formatNumber(t.requiresManualAction)}</td>
                      <td className="py-2 text-muted-foreground">{t.lastRunAt ? formatDateTime(t.lastRunAt) : 'N/A'}</td>
                    </tr>
                  ))}
                  {(data?.automationTaskPerformance || []).length === 0 && <tr><td colSpan={6} className="py-6 text-center text-muted-foreground">No automation executions in this range.</td></tr>}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        <Card className="print-block">
          <CardHeader><CardTitle>Export / report notes</CardTitle><CardDescription>Exports include metadata and clearly separate local data from Meta insights.</CardDescription></CardHeader>
          <CardContent className="space-y-3 text-sm text-muted-foreground">
            <div className="rounded-md border bg-background/30 p-3">
              <div className="font-medium text-foreground mb-1">What is included</div>
              <ul className="list-disc pl-5 space-y-1">
                <li>Report metadata: generated time, range, timezone, and active filters.</li>
                <li>Local publishing performance from real PublishJob/PublishingHistory records.</li>
                <li>Automation runs/failures/manual actions from AutomationTaskExecution records.</li>
                <li>Meta Page Insights only when officially synced and available.</li>
              </ul>
            </div>
            <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3">
              <div className="font-medium text-warning-text mb-1 flex items-center gap-2"><AlertTriangle className="h-4 w-4" />Data integrity</div>
              <ul className="list-disc pl-5 space-y-1">
                {(data?.notes || ['0 means a real zero. N/A/unavailable means not synced or not available.']).map((n: string, i: number) => <li key={i}>{n}</li>)}
              </ul>
            </div>
            {sync.lastError && <div className="rounded-md border border-red-500/30 bg-red-500/10 p-3 text-danger-text">Last sync issue: {sync.lastError}</div>}
          </CardContent>
        </Card>
      </div>

      <Card className="print-block">
        <CardHeader><CardTitle>Content performance</CardTitle><CardDescription>Local per-post history rows (real outcomes only). Search/sort/filter using the controls above.</CardDescription></CardHeader>
        <CardContent className="overflow-auto">
          <table className="w-full text-sm" data-testid="analytics-content-table">
            <thead><tr className="text-left text-muted-foreground border-b"><th className="py-2 pr-3">Published</th><th className="py-2 pr-3">Page</th><th className="py-2 pr-3">Type</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Media</th><th className="py-2 pr-3">Post ID</th><th className="py-2">Details</th></tr></thead>
            <tbody>
              {(data?.contentPerformance || []).slice(0, 100).map((r: any) => (
                <tr key={r.id} className="border-b border-border/50 align-top">
                  <td className="py-2 pr-3 whitespace-nowrap text-muted-foreground">{formatDateTime(r.publishedAt)}</td>
                  <td className="py-2 pr-3"><div>{r.pageName}</div><div className="text-xs text-muted-foreground">{r.accountName}</div></td>
                  <td className="py-2 pr-3">{r.contentType}</td>
                  <td className="py-2 pr-3"><Badge tone={statusTone(r.status)}>{statusLabel(r.status)}</Badge></td>
                  <td className="py-2 pr-3 text-muted-foreground">{r.mediaName || '—'}</td>
                  <td className="py-2 pr-3 text-xs font-mono text-muted-foreground">{r.postId || '—'}</td>
                  <td className="py-2 text-xs text-muted-foreground max-w-[320px]"><div className="truncate" title={r.caption || ''}>{r.caption || '—'}</div>{r.errorMessage && <div className="text-danger-text truncate" title={r.errorMessage}>{r.errorMessage}</div>}</td>
                </tr>
              ))}
              {(data?.contentPerformance || []).length === 0 && <tr><td colSpan={7} className="py-6 text-center text-muted-foreground">No content rows in this range.</td></tr>}
            </tbody>
          </table>
          {(data?.contentPerformance || []).length > 100 && <p className="text-xs text-muted-foreground mt-2">Showing first 100 rows. Use Export CSV/JSON for the full filtered report.</p>}
        </CardContent>
      </Card>
    </div>
  )
}

function Stat({ title, value, tone, subtitle }: { title: string; value: any; tone: 'primary' | 'success' | 'warning' | 'danger' | 'muted'; subtitle?: string }) {
  const toneClasses: Record<string, string> = { primary: 'text-primary', success: 'text-success-text', warning: 'text-warning-text', danger: 'text-danger-text', muted: 'text-foreground' }
  return (
    <Card className="print-block">
      <CardContent className="p-4">
        <p className="text-sm text-muted-foreground">{title}</p>
        <p className={`mt-2 text-2xl font-semibold ${value ? toneClasses[tone] : 'text-foreground'}`}>{displayValue(value)}</p>
        {subtitle && <p className="mt-1 text-xs text-muted-foreground">{subtitle}</p>}
      </CardContent>
    </Card>
  )
}

function MiniStat({ label, value }: { label: string; value: any }) {
  return (
    <div className="rounded-md border bg-background/30 p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold">{formatNumber(Number(value || 0))}</div>
    </div>
  )
}
