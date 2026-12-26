import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useOutletContext } from 'react-router-dom'
import { Flag, RefreshCw, ExternalLink, CheckSquare, Square, History } from 'lucide-react'
import { api } from '@/lib/api'
import type { LayoutContext } from '@/components/layout/AppLayout'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/field'
import { EmptyState } from '@/components/EmptyState'
import { Avatar } from '@/components/ui/avatar'
import { Notice } from '@/components/ui/notice'
import { PageHeader } from '@/components/PageHeader'
import { useLatest } from '@/hooks/useLatest'
import { statusTone } from '@/lib/utils'

export default function PagesPage() {
  const navigate = useNavigate()
  const { refreshKey, setRefreshing } = useOutletContext<LayoutContext>()
  const [pages, setPages] = useState<any[]>([])
  const [accounts, setAccounts] = useState<any[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [accountFilter, setAccountFilter] = useState<string>('all')
  const [q, setQ] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const latest = useLatest()

  async function load() {
    const isLatest = latest()
    setLoading(true)
    setRefreshing(true)
    try {
      const [p, a, s] = await Promise.all([api.pages(), api.accounts(), api.selectedPages()])
      if (!isLatest()) return
      setPages(p)
      setAccounts(a)
      setSelected(s)
      setLoadError(null)
    } catch (e: any) {
      if (isLatest()) setLoadError(e.message || 'Failed to load pages')
    } finally {
      if (isLatest()) { setLoading(false); setRefreshing(false) }
    }
  }

  useEffect(() => { load() }, [refreshKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = useMemo(() => pages.filter((p) => {
    if (accountFilter !== 'all' && p.accountId !== accountFilter) return false
    if (q && !`${p.pageName} ${p.pageId} ${p.category || ''} ${p.account?.accountName || ''}`.toLowerCase().includes(q.toLowerCase())) return false
    return true
  }), [pages, accountFilter, q])

  async function toggle(id: string) {
    const before = selected
    const next = selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]
    setSelected(next) // Before saving, so a quick second click builds on this one.
    try {
      await api.setSelectedPages(next)
    } catch (e: any) {
      setSelected(before)
      setError(e.message || 'Failed to save selection')
    }
  }

  async function clearSelection() {
    try {
      const saved = await api.setSelectedPages([])
      setSelected(saved)
      setNotice('Page selection cleared.')
    } catch (e: any) {
      setError(e.message)
    }
  }

  async function syncAll() {
    const connected = accounts.filter((a) => a.connectionStatus === 'connected')
    if (connected.length === 0) {
      setError('Connect a Meta account first.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      let total = 0
      for (const account of connected) {
        const res = await api.syncAccount(account.id)
        total += res.count
      }
      setNotice(`Refreshed authorized Pages: ${total} total across ${connected.length} account(s).`)
      await load()
    } catch (e: any) {
      await load()
      setError(e.message || 'Failed to refresh Pages')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Facebook Pages" subtitle="Synced from authorized accounts. Select one or more Pages for publishing workflows.">
        <Button variant="outline" onClick={syncAll} disabled={busy}>
          <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />{busy ? 'Syncing...' : 'Sync from Meta'}
        </Button>
      </PageHeader>

      {loadError && <Notice tone="danger">{loadError}</Notice>}
      {error && <Notice tone="danger" onDismiss={() => setError(null)}>{error}</Notice>}
      {notice && <Notice tone="success" onDismiss={() => setNotice(null)}>{notice}</Notice>}

      <Card className={selected.length ? 'border-primary/30 bg-primary/5' : ''}>
        <CardContent className="p-4 flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-sm">
            {selected.length ? <CheckSquare className="h-4 w-4 text-primary" /> : <Square className="h-4 w-4 text-muted-foreground" />}
            <span className="font-medium">{selected.length} Page(s) selected</span>
          </div>
          {selected.length > 0 && (
            <>
              <div className="flex flex-wrap gap-2">
                {selected.map((id) => {
                  const p = pages.find((x) => x.id === id)
                  return p ? <Badge key={id} tone="primary">{p.pageName}</Badge> : null
                })}
              </div>
              <Button variant="ghost" size="sm" className="ml-auto" onClick={clearSelection}>Clear selection</Button>
            </>
          )}
          {selected.length === 0 && (
            <p className="text-xs text-muted-foreground">Selected Pages are ticked for you when you open Reels, Posts, Stories, or the Scheduler.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-start justify-between gap-4 space-y-0">
          <div>
            <CardTitle>Pages</CardTitle>
            <CardDescription>Filter by account, search by name/category, and review connection status.</CardDescription>
          </div>
          <Badge tone="muted">{filtered.length} shown</Badge>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col md:flex-row gap-3">
            <Input placeholder="Search pages, IDs, accounts..." value={q} onChange={(e) => setQ(e.target.value)} className="md:max-w-sm" />
            <Select
              className="w-auto"
              value={accountFilter}
              onChange={(e) => setAccountFilter(e.target.value)}
            >
              <option value="all">All accounts</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.accountName}</option>)}
            </Select>
          </div>

          {loading && <p className="text-sm text-muted-foreground">Loading pages...</p>}

          {!loading && filtered.length === 0 && (
            <EmptyState
              title="No Pages found"
              description="Connect a Facebook account via Meta OAuth, then use Sync from Meta to load authorized Pages."
              action={<Button onClick={() => (window.location.hash = '#/accounts')}><Flag className="h-4 w-4" />Go to Accounts</Button>}
            />
          )}

          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {filtered.map((p) => {
              const isSelected = selected.includes(p.id)
              return (
                <div key={p.id} className={`rounded-lg border p-4 ${isSelected ? 'border-primary/40 bg-primary/5' : 'bg-background/30'}`}>
                  <div className="flex items-start gap-3">
                    <button
                      onClick={() => toggle(p.id)}
                      className="mt-1 text-primary"
                      title={isSelected ? 'Deselect Page' : 'Select Page'}
                      aria-pressed={isSelected}
                      aria-label={`Select ${p.pageName}`}
                    >
                      {isSelected ? <CheckSquare className="h-5 w-5" /> : <Square className="h-5 w-5 text-muted-foreground" />}
                    </button>
                    <Avatar src={p.profilePictureUrl} name={p.pageName} className="h-10 w-10" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-medium text-foreground truncate">{p.pageName}</p>
                        <Badge tone={statusTone(p.connectionStatus)}>{p.connectionStatus}</Badge>
                      </div>
                      <p className="text-xs text-muted-foreground truncate mt-1">{p.account?.accountName || 'Unknown account'}</p>
                      <p className="text-[11px] text-muted-foreground mt-1 truncate">
                        {p.category ? `${p.category} · ` : ''}ID: {p.pageId}
                      </p>
                      {p.lastErrorMessage && <p className="text-[11px] text-warning-text mt-1 truncate">{p.lastErrorMessage}</p>}
                    </div>
                  </div>
                  <div className="mt-3 flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => navigate('/browser', { state: { page: p } })}
                      title="Prepare a managed browser tab for this Page"
                    >
                      <ExternalLink className="h-3.5 w-3.5" /> Open
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => (window.location.hash = '#/history')} title="View publishing history">
                      <History className="h-3.5 w-3.5" /> History
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
