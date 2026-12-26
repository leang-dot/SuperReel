import { useEffect, useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Download, RefreshCw, Search, AlertTriangle } from 'lucide-react'
import { api } from '@/lib/api'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { EmptyState } from '@/components/EmptyState'
import { formatDateTime, formatNumber, statusTone } from '@/lib/utils'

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
const COLORS = ['#22c55e', '#ef4444', '#f59e0b', '#60a5fa', '#a78bfa']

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
  const [notice, setNotice] = useState<string | null>(null)

  async function load(f: Filters) {
    setLoading(true)
    setError(null)
    try {
      const params: any = { ...f }
      if (f.range !== 'custom') { delete params.from; delete params.to }
      const res = await api.analyticsOverview(params)
      setData(res)
    } catch (e: any) {
      setError(e.message || 'Failed to load analytics')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load(applied) }, [applied]) // eslint-disable-line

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
      setNotice(`Meta insights sync finished (${result?.status || 'unknown'}). Pages: ${totals.pages ?? 0}, ok: ${totals.ok ?? 0}, unavailable: ${totals.unavailable ?? 0}, errors: ${totals.errors ?? 0}.`)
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

  function exportPdf() {
    // Safe fallback: print-friendly report window the user can save as PDF.
    const w = window.open('', '_blank')
    if (!w || !data) return
    const esc = (s: any) => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    const rows = (items: any[], cols: string[]) => items.map((r) => `<tr>${cols.map((c) => `<td style="border:1px solid #ddd;padding:4px;font-size:11px">${esc(r[c])}</td>`).join('')}</tr>`).join('')
    const table = (title: string, items: any[], cols: string[]) => `<h3>${esc(title)}</h3><table style="border-collapse:collapse;width:100%"><thead><tr>${cols.map((c)=>`<th style="border:1px solid #ddd;padding:4px;font-size:11px;text-align:left;background:#f5f5f5">${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows(items, cols)}</tbody></table>`
    w.document.write(`<html><head><title>SuperReel Analytics Report</title></head><body style="font-family:Arial,sans-serif;padding:20px;color:#111">
      <h1>SuperReel Analytics Report</h1>
      <p>Generated: ${esc(data.generatedAt)}<br/>Range: ${esc(data.range?.label)}<br/>Filters: account=${esc(data.filters?.accountId||'all')}, page=${esc(data.filters?.pageId||'all')}, contentType=${esc(data.filters?.contentType||'all')}, task=${esc(data.filters?.taskId||'all')}, search=${esc(data.filters?.q||'')}</p>
      <p>Meta sync: ${esc(data.sync?.status)} ${esc(data.sync?.lastSyncedAt || 'never')} ${esc(data.sync?.lastError || '')}</p>
      ${table('Summary', [data.totals], ['published','failed','manual','cancelled','scheduled','successRate'])}
      ${table('By Day (Local)', data.byDay||[], ['date','published','failed','manual','scheduled','cancelled'])}
      ${table('By Content Type (Local)', data.byContentType||[], ['contentType','published','failed','manual','scheduled','cancelled'])}
      ${table('Account Performance (Local)', data.accountPerformance||[], ['accountName','published','failed','manual','cancelled','successRate','lastPublishedAt'])}
      ${table('Page Performance (Local)', data.pagePerformance||[], ['pageName','accountName','published','failed','manual','scheduled','successRate','lastPublishedAt','lastError'])}
      ${table('Automation Tasks (Local)', data.automationTaskPerformance||[], ['name','status','contentType','runs','published','failed','requiresManualAction','approvals','lastRunAt'])}
      <h3>Notes</h3><ul>${(data.notes||[]).map((n:string)=>`<li>${esc(n)}</li>`).join('')}</ul>
      <script>window.onload=()=>window.print()</script>
    </body></html>`)
    w.document.close()
  }

  const t = data?.totals || {}
  const byDay = data?.byDay || []
  const byType = data?.byContentType || []
  const sync = data?.sync || {}

  return (
    <div className="space-y-6" data-testid="analytics-page">
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div>
          <h2 className="page-title">Analytics & Reporting</h2>
          <p className="page-subtitle">Local publishing data is always real. Meta Page insights are shown only when officially synced and available.</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button variant="outline" onClick={() => load(applied)} disabled={loading} data-testid="analytics-refresh"><RefreshCw className={`h-4 w-4 mr-2 ${loading ? 'animate-spin' : ''}`} />Refresh</Button>
          <Button variant="outline" onClick={syncNow} disabled={syncing} data-testid="analytics-sync-meta"><RefreshCw className={`h-4 w-4 mr-2 ${syncing ? 'animate-spin' : ''}`} />{syncing ? 'Syncing Meta…' : 'Sync Meta insights'}</Button>
          <Button variant="outline" onClick={exportCsv} data-testid="analytics-export-csv"><Download className="h-4 w-4 mr-2" />Export CSV</Button>
          <Button variant="outline" onClick={exportPdf} data-testid="analytics-export-pdf"><Download className="h-4 w-4 mr-2" />Export PDF</Button>
          <Button variant="outline" onClick={exportJson} data-testid="analytics-export-json"><Download className="h-4 w-4 mr-2" />Export JSON</Button>
        </div>
      </div>

      {error && <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300" data-testid="analytics-error">{error}</div>}
      {notice && <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200" data-testid="analytics-notice">{notice}</div>}

      <Card>
        <CardHeader>
          <CardTitle>Filters</CardTitle>
          <CardDescription>All charts and tables use the selected range in Asia/Phnom_Penh by default. Zero means a real zero; N/A means unavailable/not synced.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
          <label className="text-sm"><span className="text-muted-foreground">Date range</span>
            <select className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" data-testid="analytics-range" value={filters.range} onChange={(e) => setFilters({ ...filters, range: e.target.value })}>
              <option value="today">Today</option>
              <option value="last_7d">Last 7 days</option>
              <option value="last_30d">Last 30 days</option>
              <option value="last_90d">Last 90 days</option>
              <option value="this_month">This month</option>
              <option value="previous_month">Previous month</option>
              <option value="custom">Custom</option>
            </select>
          </label>
          <label className="text-sm"><span className="text-muted-foreground">From</span><Input data-testid="analytics-from" className="mt-1" type="date" value={filters.from} onChange={(e)=>setFilters({ ...filters, from: e.target.value })} disabled={filters.range !== 'custom'} /></label>
          <label className="text-sm"><span className="text-muted-foreground">To</span><Input data-testid="analytics-to" className="mt-1" type="date" value={filters.to} onChange={(e)=>setFilters({ ...filters, to: e.target.value })} disabled={filters.range !== 'custom'} /></label>
          <label className="text-sm"><span className="text-muted-foreground">Account</span>
            <select className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" data-testid="analytics-account" value={filters.accountId} onChange={(e)=>setFilters({ ...filters, accountId: e.target.value, pageId: 'all' })}>
              <option value="all">All accounts</option>
              {accounts.map((a: any) => <option key={a.accountId} value={a.accountId}>{a.accountName}</option>)}
            </select>
          </label>
          <label className="text-sm"><span className="text-muted-foreground">Page</span>
            <select className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" data-testid="analytics-page" value={filters.pageId} onChange={(e)=>setFilters({ ...filters, pageId: e.target.value })}>
              <option value="all">All pages</option>
              {pages.map((p: any) => <option key={p.pageRowId} value={p.pageRowId}>{p.pageName}</option>)}
            </select>
          </label>
          <label className="text-sm"><span className="text-muted-foreground">Content type</span>
            <select className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" data-testid="analytics-content-type" value={filters.contentType} onChange={(e)=>setFilters({ ...filters, contentType: e.target.value })}>
              <option value="all">All types</option>
              <option value="reel">Reel</option>
              <option value="picture">Picture</option>
              <option value="story">Story</option>
            </select>
          </label>
          <label className="text-sm"><span className="text-muted-foreground">Automation task</span>
            <select className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" data-testid="analytics-task" value={filters.taskId} onChange={(e)=>setFilters({ ...filters, taskId: e.target.value })}>
              <option value="all">All tasks</option>
              {tasks.map((t: any) => <option key={t.taskId} value={t.taskId}>{t.name}</option>)}
            </select>
          </label>
          <label className="text-sm"><span className="text-muted-foreground">Sort content</span>
            <select className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" data-testid="analytics-sort" value={filters.sort} onChange={(e)=>setFilters({ ...filters, sort: e.target.value })}>
              <option value="published_desc">Newest publish</option>
              <option value="published_asc">Oldest publish</option>
              <option value="page_asc">Page name</option>
              <option value="status_asc">Status</option>
            </select>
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
            <span data-testid="analytics-sync-status">Meta sync: <Badge tone={metricTone(sync.status || 'never')}>{sync.status || 'never'}</Badge>{' '}Last synced: {sync.lastSyncedAt ? formatDateTime(sync.lastSyncedAt) : 'Never'}</span>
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
        <Card>
          <CardHeader><CardTitle>Publishing outcomes over time</CardTitle><CardDescription>Local publish history grouped by day in the selected range.</CardDescription></CardHeader>
          <CardContent className="h-80" data-testid="analytics-chart-outcomes">
            {byDay.length === 0 ? <EmptyState title="No data" description="No publishing records in this range." /> : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={byDay}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Line type="monotone" dataKey="published" stroke="#22c55e" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="failed" stroke="#ef4444" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="manual" stroke="#f59e0b" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Content type breakdown</CardTitle><CardDescription>Local outcomes by content type.</CardDescription></CardHeader>
          <CardContent className="h-80" data-testid="analytics-chart-types">
            {byType.length === 0 ? <EmptyState title="No data" description="No content records in this range." /> : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={byType}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                  <XAxis dataKey="contentType" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="published" fill="#22c55e" />
                  <Bar dataKey="failed" fill="#ef4444" />
                  <Bar dataKey="manual" fill="#f59e0b" />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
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

        <Card>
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

      <Card>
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
                  <div className="text-xs text-muted-foreground">{p.accountName} • Sync: {p.syncStatus} • Last synced: {p.lastSyncedAt ? formatDateTime(p.lastSyncedAt) : 'Never'}</div>
                  {p.syncError && <div className="text-xs text-amber-300 mt-1">{p.syncError}</div>}
                </div>
                <Badge tone={metricTone(p.syncStatus)}>{p.syncStatus}</Badge>
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {(data?.metricCatalog || []).map((m: any) => {
                  const v = p.metrics?.[m.key] || { status: 'not_synced', value: null, note: 'Not synced.' }
                  return (
                    <div key={m.key} className="rounded-md border bg-background/30 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-xs text-muted-foreground">{m.label}</div>
                        <Badge tone={metricTone(v.status)}>{v.status}</Badge>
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
        <Card>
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

        <Card>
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
              <div className="font-medium text-amber-200 mb-1 flex items-center gap-2"><AlertTriangle className="h-4 w-4" />Data integrity</div>
              <ul className="list-disc pl-5 space-y-1">
                {(data?.notes || ['0 means a real zero. N/A/unavailable means not synced or not available.']).map((n: string, i: number) => <li key={i}>{n}</li>)}
              </ul>
            </div>
            {sync.lastError && <div className="rounded-md border border-red-500/30 bg-red-500/10 p-3 text-red-300">Last sync issue: {sync.lastError}</div>}
          </CardContent>
        </Card>
      </div>

      <Card>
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
                  <td className="py-2 pr-3"><Badge tone={statusTone(r.status)}>{r.status}</Badge></td>
                  <td className="py-2 pr-3 text-muted-foreground">{r.mediaName || '—'}</td>
                  <td className="py-2 pr-3 text-xs font-mono text-muted-foreground">{r.postId || '—'}</td>
                  <td className="py-2 text-xs text-muted-foreground max-w-[320px]"><div className="truncate" title={r.caption || ''}>{r.caption || '—'}</div>{r.errorMessage && <div className="text-red-300 truncate" title={r.errorMessage}>{r.errorMessage}</div>}</td>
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
  const toneClasses: Record<string, string> = { primary: 'text-primary', success: 'text-emerald-400', warning: 'text-amber-400', danger: 'text-red-400', muted: 'text-foreground' }
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-sm text-muted-foreground">{title}</p>
        <p className={`mt-2 text-2xl font-semibold ${toneClasses[tone]}`}>{displayValue(value)}</p>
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
