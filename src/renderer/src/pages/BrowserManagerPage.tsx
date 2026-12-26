import { useEffect, useMemo, useState } from 'react'
import { useLocation, useOutletContext } from 'react-router-dom'
import {
  Monitor,
  Plus,
  RefreshCw,
  Trash2,
  ExternalLink,
  ArrowDown,
  ArrowUp,
  Square,
  Play,
  Pause,
  ShieldCheck,
  Check,
  AlertTriangle,
  Link2
} from 'lucide-react'
import { api } from '@/lib/api'
import type { LayoutContext } from '@/components/layout/AppLayout'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { EmptyState } from '@/components/EmptyState'
import { formatDateTime, statusTone } from '@/lib/utils'

type ScrollConfig = { direction: 'up' | 'down'; amount: number }

export default function BrowserManagerPage() {
  const { refreshKey, setRefreshing } = useOutletContext<LayoutContext>()
  const location = useLocation()
  const incomingPage = useMemo(() => (location.state as any)?.page || null, [location.state])

  const [sessions, setSessions] = useState<any[]>([])
  const [accounts, setAccounts] = useState<any[]>([])
  const [pages, setPages] = useState<any[]>([])
  const [state, setState] = useState<{ scrolling: string[]; paused: string[]; sessions: number }>({
    scrolling: [],
    paused: [],
    sessions: 0
  })
  const [sessionName, setSessionName] = useState('')
  const [newSessionAccountId, setNewSessionAccountId] = useState('')
  const [selectedSessionId, setSelectedSessionId] = useState('')
  const [tabName, setTabName] = useState('')
  const [tabUrl, setTabUrl] = useState('https://www.facebook.com')
  const [tabPageRef, setTabPageRef] = useState('')
  const [scrollConfig, setScrollConfig] = useState<Record<string, ScrollConfig>>({})
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  async function load() {
    setLoading(true)
    setError(null)
    setRefreshing(true)
    try {
      const [s, a, p, b] = await Promise.all([
        api.browserSessions(),
        api.accounts(),
        api.pages(),
        api.browserState()
      ])
      setSessions(s)
      setAccounts(a)
      setPages(p)
      setState(b)
      setSelectedSessionId((prev) => {
        if (prev && s.some((item) => item.id === prev && item.inMemory)) return prev
        return s.find((item) => item.inMemory)?.id || ''
      })
    } catch (e: any) {
      setError(e.message || 'Failed to load browser sessions')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  useEffect(() => { load() }, [refreshKey]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!incomingPage) return
    setTabName(`${incomingPage.pageName || 'Facebook Page'} - browser tab`)
    setTabUrl('https://www.facebook.com')
    setTabPageRef(incomingPage.id || '')
    setNotice(`Prepared a browser tab for ${incomingPage.pageName || 'this Page'}. Create or select a session, then open the tab.`)
  }, [incomingPage]) // eslint-disable-line react-hooks/exhaustive-deps

  const runningSessions = sessions.filter((s) => s.inMemory)
  const selectedSession = sessions.find((s) => s.id === selectedSessionId)
  const activeTabs = sessions.reduce((n, s) => n + (s.tabs || []).filter((t: any) => t.status === 'open').length, 0)

  async function createSession() {
    setBusy('new-session')
    setError(null)
    try {
      const created = await api.createBrowserSession({
        sessionName: sessionName.trim(),
        accountId: newSessionAccountId || null
      })
      setSessionName('')
      setSelectedSessionId(created.id)
      setNotice(`Created isolated browser session "${created.sessionName}".`)
      await load()
    } catch (e: any) {
      setError(e.message || 'Failed to create browser session')
    } finally {
      setBusy(null)
    }
  }

  async function removeSession(session: any) {
    if (!confirm(`Close browser session "${session.sessionName}" and all of its tabs?`)) return
    setBusy(session.id)
    try {
      await api.closeBrowserSession(session.id)
      setNotice(`Closed browser session "${session.sessionName}".`)
      await load()
    } catch (e: any) {
      setError(e.message || 'Failed to close browser session')
    } finally {
      setBusy(null)
    }
  }

  async function openTab() {
    if (!selectedSessionId) {
      setError('Create or select a running browser session first.')
      return
    }
    setBusy('new-tab')
    setError(null)
    try {
      await api.createBrowserTab({
        sessionId: selectedSessionId,
        tabName: tabName.trim(),
        url: tabUrl.trim(),
        pageRef: tabPageRef || null
      })
      setTabName('')
      setTabPageRef('')
      setNotice('Tab opened in the managed browser.')
      await load()
    } catch (e: any) {
      setError(e.message || 'Failed to open tab')
    } finally {
      setBusy(null)
    }
  }

  async function runTabAction(tab: any, action: () => Promise<unknown>, success: string) {
    setBusy(tab.id)
    setError(null)
    try {
      await action()
      setNotice(success)
      await load()
    } catch (e: any) {
      setError(e.message || 'Browser action failed')
    } finally {
      setBusy(null)
    }
  }

  async function scrollAction(tab: any, action: 'once' | 'start' | 'pause' | 'resume' | 'stop') {
    const config = scrollConfig[tab.id] || { direction: 'down', amount: 600 }
    await runTabAction(
      tab,
      () => api.scrollBrowserTab(tab.id, { action, ...config }),
      `Scroll ${action} applied to "${tab.tabName}".`
    )
  }

  async function stopAll() {
    setBusy('stop-all')
    try {
      const result = await api.browserStopAll()
      setNotice(`Stopped ${result.stoppedScrolls} scroll loop(s) and ${result.stoppedPages} page load(s).`)
      await load()
    } catch (e: any) {
      setError(e.message || 'Failed to stop browser activity')
    } finally {
      setBusy(null)
    }
  }

  function updateScrollConfig(tabId: string, patch: Partial<ScrollConfig>) {
    setScrollConfig((prev) => {
      const base = prev[tabId] || { direction: 'down' as const, amount: 600 }
      return {
        ...prev,
        [tabId]: { direction: base.direction, amount: base.amount, ...patch }
      }
    })
  }

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div>
          <h2 className="page-title">Browser Manager</h2>
          <p className="page-subtitle">
            User-controlled Playwright sessions with isolated profiles. No cookie import, password capture, or security bypass.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={load} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-2 ${loading ? 'animate-spin' : ''}`} />Refresh
          </Button>
          <Button variant="destructive" onClick={stopAll} disabled={busy === 'stop-all'}>
            <Square className="h-4 w-4 mr-2" />Stop All
          </Button>
        </div>
      </div>

      {error && <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">{error}</div>}
      {notice && <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">{notice}</div>}

      <div className="grid gap-6 xl:grid-cols-[1fr_1.2fr]">
        <Card>
          <CardHeader>
            <CardTitle>Create session</CardTitle>
            <CardDescription>Each session gets its own Chrome profile directory and can be linked to an account.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="browser-session-name">Session name</label>
              <Input
                id="browser-session-name"
                placeholder="Session name (e.g. Main account browser)"
                value={sessionName}
                onChange={(e) => setSessionName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && createSession()}
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="browser-session-account">Linked account (optional)</label>
              <select
                id="browser-session-account"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={newSessionAccountId}
                onChange={(e) => setNewSessionAccountId(e.target.value)}
              >
                <option value="">No account link</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.accountName}</option>)}
              </select>
            </div>
            <Button className="w-full" onClick={createSession} disabled={!sessionName.trim() || busy === 'new-session'}>
              <Plus className="h-4 w-4 mr-2" />{busy === 'new-session' ? 'Creating...' : 'Create session'}
            </Button>
            <div className="rounded-lg border bg-background/40 p-3 text-xs text-muted-foreground space-y-1">
              <p className="flex items-center gap-1.5 font-medium text-foreground"><ShieldCheck className="h-3.5 w-3.5" />Safe automation boundary</p>
              <p>Tabs open only http(s) URLs you provide. All actions are manual and visible in the managed browser.</p>
              <p>Sessions are not reused automatically after an app restart.</p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Runtime state</CardTitle>
            <CardDescription>Live status of in-memory browser sessions and interaction helpers.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border bg-background/40 p-4">
                <p className="text-2xl font-semibold">{state.sessions}</p>
                <p className="text-xs text-muted-foreground mt-1">Running sessions</p>
              </div>
              <div className="rounded-lg border bg-background/40 p-4">
                <p className="text-2xl font-semibold">{activeTabs}</p>
                <p className="text-xs text-muted-foreground mt-1">Open tabs</p>
              </div>
              <div className="rounded-lg border bg-background/40 p-4">
                <p className="text-2xl font-semibold">{state.scrolling.length + state.paused.length}</p>
                <p className="text-xs text-muted-foreground mt-1">Active scroll helpers</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Badge tone="success">{runningSessions.length} session(s) available</Badge>
              <Badge tone={state.scrolling.length ? 'warning' : 'muted'}>{state.scrolling.length} scrolling</Badge>
              <Badge tone={state.paused.length ? 'warning' : 'muted'}>{state.paused.length} paused</Badge>
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Use <strong>Stop All</strong> to immediately clear scroll loops and stop page loads across every managed tab.
            </p>
          </CardContent>
        </Card>
      </div>

      {loading && <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">Loading browser sessions...</CardContent></Card>}

      {!loading && sessions.length === 0 && (
        <EmptyState
          title="No browser sessions"
          description="Create an isolated browser session to open and manage tabs for authorized manual workflows."
          action={<Button onClick={() => document.getElementById('browser-session-name')?.focus()}><Plus className="h-4 w-4 mr-2" />Create your first session</Button>}
        />
      )}

      <div className="space-y-4">
        {sessions.map((session) => {
          const sessionTabs = session.tabs || []
          const isSelected = session.id === selectedSessionId
          return (
            <Card key={session.id} data-testid="browser-session" className={isSelected && session.inMemory ? 'border-primary/30' : ''}>
              <CardHeader className="flex-row items-start justify-between gap-4 space-y-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <CardTitle className="truncate">{session.sessionName}</CardTitle>
                    <Badge tone={statusTone(session.status)}>{session.status}</Badge>
                    {!session.inMemory && <Badge tone="muted">not running</Badge>}
                    {session.inMemory && <Badge tone="success"><Check className="h-3 w-3 mr-1" />isolated</Badge>}
                  </div>
                  <CardDescription className="mt-1 truncate">
                    {session.account?.accountName ? `Linked account: ${session.account.accountName} · ` : 'Unlinked session · '}
                    Created {formatDateTime(session.createdAt)}
                  </CardDescription>
                  <p className="text-[11px] text-muted-foreground mt-1 truncate" title={session.profilePath || ''}>
                    Profile: {session.profilePath || 'not created'}
                  </p>
                </div>
                <div className="flex gap-2 shrink-0">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setSelectedSessionId(session.id)}
                    disabled={!session.inMemory}
                  >
                    {isSelected ? 'Selected' : 'Select'}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => removeSession(session)}
                    disabled={busy === session.id}
                    title="Close session"
                  >
                    <Trash2 className="h-4 w-4 text-muted-foreground" />
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {!session.inMemory && (
                  <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-300 flex items-start gap-2">
                    <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                    This session record is closed. Create a new session to open tabs in the current app process.
                  </div>
                )}

                {session.inMemory && isSelected && (
                  <div className="rounded-lg border bg-background/30 p-4 space-y-3">
                    <div className="flex items-center gap-2 text-sm font-medium">
                      <Link2 className="h-4 w-4 text-primary" />Open a tab in this session
                    </div>
                    <div className="grid gap-3 lg:grid-cols-3">
                      <Input
                        placeholder="Tab name"
                        value={tabName}
                        onChange={(e) => setTabName(e.target.value)}
                      />
                      <Input
                        placeholder="https://www.facebook.com or another http(s) URL"
                        value={tabUrl}
                        onChange={(e) => setTabUrl(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && openTab()}
                      />
                      <select
                        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                        value={tabPageRef}
                        onChange={(e) => setTabPageRef(e.target.value)}
                        aria-label="Linked Facebook Page for tab"
                      >
                        <option value="">No linked Page</option>
                        {pages.map((p) => (
                          <option key={p.id} value={p.id}>{p.pageName} · {p.account?.accountName || 'Unknown account'}</option>
                        ))}
                      </select>
                    </div>
                    <Button size="sm" onClick={openTab} disabled={!tabUrl.trim() || busy === 'new-tab'}>
                      <ExternalLink className="h-4 w-4 mr-2" />{busy === 'new-tab' ? 'Opening...' : 'Open tab'}
                    </Button>
                  </div>
                )}

                {sessionTabs.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No tabs in this session yet.</p>
                ) : (
                  <div className="grid gap-3 2xl:grid-cols-2">
                    {sessionTabs.map((tab: any) => {
                      const config = scrollConfig[tab.id] || { direction: 'down', amount: 600 }
                      const isScrolling = state.scrolling.includes(tab.id)
                      const isPaused = state.paused.includes(tab.id)
                      return (
                        <div key={tab.id} data-testid="browser-tab" className="rounded-lg border bg-background/30 p-4 space-y-3">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <p className="font-medium text-foreground truncate">{tab.tabName}</p>
                                <Badge tone={statusTone(tab.status)}>{tab.status}</Badge>
                                {tab.active && <Badge tone="primary">active</Badge>}
                                {isScrolling && <Badge tone="warning">scrolling</Badge>}
                                {isPaused && <Badge tone="muted">paused</Badge>}
                              </div>
                              <p className="text-xs text-muted-foreground mt-1 truncate" title={tab.url || ''}>{tab.url || 'No URL'}</p>
                            </div>
                          </div>

                          <div className="flex flex-wrap gap-2">
                            <Button variant="outline" size="sm" onClick={() => runTabAction(tab, () => api.switchBrowserTab(tab.id), `Switched to "${tab.tabName}".`)} disabled={!session.inMemory || busy === tab.id} title="Switch to tab">
                              <Monitor className="h-3.5 w-3.5 mr-1" />Switch
                            </Button>
                            <Button variant="outline" size="sm" onClick={() => runTabAction(tab, () => api.refreshBrowserTab(tab.id), `Refreshed "${tab.tabName}".`)} disabled={!session.inMemory || busy === tab.id} title="Refresh tab">
                              <RefreshCw className="h-3.5 w-3.5 mr-1" />Refresh
                            </Button>
                            <Button variant="outline" size="sm" onClick={async () => {
                              const next = window.prompt('New tab name', tab.tabName)
                              if (next?.trim()) await runTabAction(tab, () => api.renameBrowserTab(tab.id, next.trim()), 'Tab renamed.')
                            }} disabled={!session.inMemory || busy === tab.id} title="Rename tab">
                              Rename
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => runTabAction(tab, () => api.closeBrowserTab(tab.id), `Closed "${tab.tabName}".`)} disabled={!session.inMemory || busy === tab.id} title="Close tab">
                              <Trash2 className="h-3.5 w-3.5 mr-1" />Close
                            </Button>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
                            <select
                              className="h-9 rounded-md border border-input bg-background px-2 text-xs"
                              value={config.direction}
                              onChange={(e) => updateScrollConfig(tab.id, { direction: e.target.value as 'up' | 'down' })}
                              aria-label={`Scroll direction for ${tab.tabName}`}
                            >
                              <option value="down">Down</option>
                              <option value="up">Up</option>
                            </select>
                            <Input
                              type="number"
                              min={100}
                              max={5000}
                              step={100}
                              className="h-9 w-24 text-xs"
                              value={config.amount}
                              onChange={(e) => updateScrollConfig(tab.id, { amount: Number(e.target.value) || 600 })}
                              aria-label={`Scroll amount for ${tab.tabName}`}
                            />
                            <Button variant="outline" size="sm" onClick={() => scrollAction(tab, 'once')} disabled={!session.inMemory || busy === tab.id} title="Scroll once">
                              {config.direction === 'up' ? <ArrowUp className="h-3.5 w-3.5 mr-1" /> : <ArrowDown className="h-3.5 w-3.5 mr-1" />}Scroll once
                            </Button>
                            <Button variant="outline" size="sm" onClick={() => scrollAction(tab, 'start')} disabled={!session.inMemory || busy === tab.id} title="Start auto scroll">
                              <Play className="h-3.5 w-3.5 mr-1" />Auto scroll
                            </Button>
                            <Button variant="outline" size="sm" onClick={() => scrollAction(tab, 'pause')} disabled={!session.inMemory || busy === tab.id} title="Pause auto scroll">
                              <Pause className="h-3.5 w-3.5 mr-1" />Pause
                            </Button>
                            <Button variant="outline" size="sm" onClick={() => scrollAction(tab, 'resume')} disabled={!session.inMemory || busy === tab.id} title="Resume auto scroll">
                              <RefreshCw className="h-3.5 w-3.5 mr-1" />Resume
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => scrollAction(tab, 'stop')} disabled={!session.inMemory || busy === tab.id} title="Stop auto scroll">
                              <Square className="h-3.5 w-3.5 mr-1" />Stop
                            </Button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          )
        })}
      </div>
    </div>
  )
}
