import { useEffect, useMemo, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import { ExternalLink, RotateCcw, Search } from 'lucide-react'
import { api } from '@/lib/api'
import type { LayoutContext } from '@/components/layout/AppLayout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Notice, type NoticeTone } from '@/components/ui/notice'
import { Select } from '@/components/ui/field'
import { EmptyState } from '@/components/EmptyState'
import { PageHeader } from '@/components/PageHeader'
import { describeResult } from '@/components/publishing/PublishItems'
import { useLatest } from '@/hooks/useLatest'
import { formatDateTime, statusLabel, statusTone } from '@/lib/utils'

const NO_FILTER = { q: '', status: 'all', contentType: 'all', accountId: 'all', pageId: 'all', from: '', to: '' }

export default function HistoryPage() {
  const { refreshKey, setRefreshing } = useOutletContext<LayoutContext>()
  const latest = useLatest()
  const [items, setItems] = useState<any[]>([])
  const [accounts, setAccounts] = useState<any[]>([])
  const [pages, setPages] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [message, setMessage] = useState<{ tone: NoticeTone; text: string } | null>(null)
  const [filters, setFilters] = useState(NO_FILTER)
  const [applied, setApplied] = useState(NO_FILTER)

  async function load() {
    const isLatest = latest()
    setLoading(true)
    setRefreshing(true)
    try {
      const params: any = {}
      Object.entries(applied).forEach(([k, v]) => { if (v && v !== 'all') params[k] = v })
      const [rows, a, p] = await Promise.all([api.history(params), api.accounts(), api.pages()])
      if (!isLatest()) return
      setItems(rows)
      setAccounts(a)
      setPages(p)
      setLoadError(null)
    } catch (e: any) {
      if (isLatest()) setLoadError(e.message || 'Failed to load publishing history')
    } finally {
      if (isLatest()) { setLoading(false); setRefreshing(false) }
    }
  }

  useEffect(() => { void load() }, [refreshKey, applied]) // eslint-disable-line react-hooks/exhaustive-deps

  const filteredPages = useMemo(() => filters.accountId === 'all' ? pages : pages.filter((p) => p.accountId === filters.accountId), [pages, filters.accountId])
  const filtered = JSON.stringify(applied) !== JSON.stringify(NO_FILTER)

  async function retry(item: any) {
    if (!window.confirm('Publish again to the Pages that failed in this job? Pages that already have the post are skipped.')) return
    setBusyId(item.id)
    setMessage(null)
    try {
      setMessage(describeResult(await api.retryPublishJob(item.jobItem.jobId, true)))
    } catch (e: any) {
      setMessage({ tone: 'danger', text: e.message || 'Retry failed' })
    }
    await load()
    setBusyId(null)
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Publishing History" subtitle="Real publishing outcomes from the local database. Only confirmed Meta results are marked published." />

      {loadError && <Notice tone="danger">{loadError}</Notice>}
      {message && <Notice tone={message.tone} onDismiss={() => setMessage(null)}>{message.text}</Notice>}

      <Card>
        <CardContent className="p-4">
          <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); setApplied({ ...filters }) }}>
            <div className="relative min-w-[260px] flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input className="pl-9" aria-label="Search history" placeholder="Search caption, page, error, post id..." value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} />
            </div>
            <Select className="w-auto" aria-label="Status" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
              <option value="all">All statuses</option>
              <option value="published">Published</option>
              <option value="failed">Failed</option>
              <option value="manual_completed">Manual completed</option>
            </Select>
            <Select className="w-auto" aria-label="Type" value={filters.contentType} onChange={(e) => setFilters({ ...filters, contentType: e.target.value })}>
              <option value="all">All types</option>
              <option value="reel">Reel</option>
              <option value="picture">Picture</option>
              <option value="story">Story</option>
            </Select>
            <Select className="w-auto max-w-[200px]" aria-label="Account" value={filters.accountId} onChange={(e) => setFilters({ ...filters, accountId: e.target.value, pageId: 'all' })}>
              <option value="all">All accounts</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.accountName}</option>)}
            </Select>
            <Select className="w-auto max-w-[200px]" aria-label="Page" value={filters.pageId} onChange={(e) => setFilters({ ...filters, pageId: e.target.value })}>
              <option value="all">All pages</option>
              {filteredPages.map((p) => <option key={p.id} value={p.id}>{p.pageName}</option>)}
            </Select>
            <label className="flex items-center gap-2 text-sm text-muted-foreground">From <Input className="w-auto" type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></label>
            <label className="flex items-center gap-2 text-sm text-muted-foreground">To <Input className="w-auto" type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></label>
            <div className="flex gap-2">
              <Button type="submit">Apply filters</Button>
              <Button type="button" variant="outline" onClick={() => { setFilters(NO_FILTER); setApplied(NO_FILTER) }}>Reset</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>History records</CardTitle>
          <CardDescription>{loading && !items.length ? 'Loading...' : `${items.length} record${items.length === 1 ? '' : 's'}${filtered ? ' match the filters' : ''}`}</CardDescription>
        </CardHeader>
        <CardContent>
          {items.length === 0 && !loading && (filtered
            ? <EmptyState title="No matching records" description="Change or reset the filters to see more." />
            : <EmptyState title="No publishing history" description="Nothing has been published yet. Results appear here for each Page." />)}
          <div className="divide-y">
            {items.map((item) => (
              <div key={item.id} data-testid="history-item" className="flex flex-wrap items-start justify-between gap-4 py-4 first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium">{item.page?.pageName || 'Page'}</p>
                    <Badge tone={statusTone(item.status)}>{statusLabel(item.status)}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {[formatDateTime(item.publishedAt), item.contentType, item.page?.account?.accountName || 'Account', item.media?.filename || 'No media record', `source: ${item.source}`].join(' · ')}
                  </p>
                  {item.caption && <p className="max-w-[75ch] whitespace-pre-wrap text-sm">{item.caption}</p>}
                  {item.errorMessage && <p className={`max-w-[75ch] whitespace-pre-wrap text-sm ${item.status === 'failed' ? 'text-danger-text' : 'text-muted-foreground'}`}>{item.errorMessage}</p>}
                  {item.postId && <p className="text-xs text-muted-foreground">Post ID: <span className="font-mono">{item.postId}</span></p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {item.postUrl && item.status === 'published' && (
                    <a href={item.postUrl} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-2 rounded-md border border-input px-3 text-sm font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      <ExternalLink className="h-4 w-4" aria-hidden />Open post
                    </a>
                  )}
                  {item.status === 'failed' && item.jobItem?.jobId && item.jobItem.status === 'Failed' && (
                    <Button size="sm" variant="outline" disabled={!!busyId} onClick={() => retry(item)}>
                      <RotateCcw className={`h-4 w-4 ${busyId === item.id ? 'animate-spin' : ''}`} />{busyId === item.id ? 'Retrying...' : 'Retry'}
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
