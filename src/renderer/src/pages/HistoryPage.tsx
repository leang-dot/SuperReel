import { useEffect, useMemo, useState } from 'react'
import { ExternalLink, RefreshCw, RotateCcw, Search } from 'lucide-react'
import { api } from '@/lib/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { EmptyState } from '@/components/EmptyState'
import { formatDateTime, statusTone } from '@/lib/utils'

export default function HistoryPage() {
  const [items, setItems] = useState<any[]>([])
  const [accounts, setAccounts] = useState<any[]>([])
  const [pages, setPages] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [filters, setFilters] = useState({ q: '', status: 'all', contentType: 'all', accountId: 'all', pageId: 'all', from: '', to: '' })

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const params: any = {}
      Object.entries(filters).forEach(([k, v]) => { if (v && v !== 'all') params[k] = v })
      const [rows, a, p] = await Promise.all([api.history(params), api.accounts(), api.pages()])
      setItems(rows)
      setAccounts(a)
      setPages(p)
    } catch (e: any) {
      setError(e.message || 'Failed to load publishing history')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, []) // eslint-disable-line

  const filteredPages = useMemo(() => filters.accountId === 'all' ? pages : pages.filter((p) => p.accountId === filters.accountId), [pages, filters.accountId])

  async function retry(item: any) {
    const jobId = item?.jobItem?.jobId
    if (!jobId) return
    if (!window.confirm('Retry failed publishing for this job? Only failed Page items will be retried and Meta will be called again.')) return
    setBusyId(item.id)
    setError(null)
    setNotice(null)
    try {
      await api.retryPublishJob(jobId, true)
      setNotice('Retry completed. History refreshed.')
      await load()
    } catch (e: any) {
      setError(e.message || 'Retry failed')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div>
          <h2 className="page-title">Publishing History</h2>
          <p className="page-subtitle">Real publishing outcomes from the local database. Only confirmed Meta results are marked published.</p>
        </div>
        <Button variant="outline" onClick={load}><RefreshCw className={`h-4 w-4 mr-2 ${loading ? 'animate-spin' : ''}`} />Refresh</Button>
      </div>

      {error && <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">{error}</div>}
      {notice && <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">{notice}</div>}

      <Card>
        <CardHeader>
          <CardTitle>Filters</CardTitle>
          <CardDescription>Search and filter by account, Page, type, status, and date range.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-3 xl:grid-cols-7">
          <div className="xl:col-span-2 relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input className="pl-9" placeholder="Search caption, page, error, post id..." value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} />
          </div>
          <select className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={filters.status} onChange={(e)=>setFilters({ ...filters, status: e.target.value })}>
            <option value="all">All statuses</option>
            <option value="published">Published</option>
            <option value="failed">Failed</option>
            <option value="manual_completed">Manual completed</option>
          </select>
          <select className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={filters.contentType} onChange={(e)=>setFilters({ ...filters, contentType: e.target.value })}>
            <option value="all">All types</option>
            <option value="reel">Reel</option>
            <option value="picture">Picture</option>
            <option value="story">Story</option>
          </select>
          <select className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={filters.accountId} onChange={(e)=>setFilters({ ...filters, accountId: e.target.value, pageId: 'all' })}>
            <option value="all">All accounts</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.accountName}</option>)}
          </select>
          <select className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={filters.pageId} onChange={(e)=>setFilters({ ...filters, pageId: e.target.value })}>
            <option value="all">All pages</option>
            {filteredPages.map((p) => <option key={p.id} value={p.id}>{p.pageName}</option>)}
          </select>
          <div className="flex gap-2">
            <Input type="date" value={filters.from} onChange={(e)=>setFilters({ ...filters, from: e.target.value })} />
          </div>
          <div className="flex gap-2">
            <Input type="date" value={filters.to} onChange={(e)=>setFilters({ ...filters, to: e.target.value })} />
          </div>
          <div className="md:col-span-3 xl:col-span-7 flex gap-2">
            <Button onClick={load}>Apply filters</Button>
            <Button variant="outline" onClick={() => { setFilters({ q:'', status:'all', contentType:'all', accountId:'all', pageId:'all', from:'', to:'' }); setTimeout(load, 0) }}>Reset</Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>History records</CardTitle>
          <CardDescription>{items.length} record(s)</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {items.length === 0 && !loading && <EmptyState title="No publishing history" description="No records match the current filters, or nothing has been published yet." />}
          {items.map((item) => (
            <div key={item.id} className="rounded-lg border bg-background/30 p-4">
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-medium text-sm">{item.page?.pageName || 'Page'}</p>
                    <Badge tone="muted">{item.page?.account?.accountName || 'Account'}</Badge>
                    <Badge tone={statusTone(item.status)}>{item.status}</Badge>
                    <Badge tone="muted">{item.contentType}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">{formatDateTime(item.publishedAt)} � {item.media?.filename || 'No media record'} � Source: {item.source}</p>
                  {item.caption && <p className="text-sm text-muted-foreground whitespace-pre-wrap">{item.caption}</p>}
                  {item.errorMessage && <p className="text-sm text-red-300 whitespace-pre-wrap">{item.errorMessage}</p>}
                  {item.postId && <p className="text-xs text-muted-foreground">Post ID: <span className="font-mono">{item.postId}</span></p>}
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {item.postUrl && item.status === 'published' && (
                    <a href={item.postUrl} target="_blank" rel="noreferrer" className="inline-flex">
                      <Button size="sm" variant="outline"><ExternalLink className="h-4 w-4 mr-2" />Open post</Button>
                    </a>
                  )}
                  {item.status === 'failed' && item.jobItem?.jobId && (
                    <Button size="sm" variant="outline" disabled={busyId === item.id} onClick={() => retry(item)}>
                      <RotateCcw className={`h-4 w-4 mr-2 ${busyId === item.id ? 'animate-spin' : ''}`} />Retry
                    </Button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}
