import { useEffect, useState } from 'react'
import { Link, useNavigate, useOutletContext } from 'react-router-dom'
import {
  Plus, Trash2, RefreshCw, Link2, Shield, Users, Unlink, ExternalLink, Clock, AlertTriangle
} from 'lucide-react'
import { api, type MetaStatus } from '@/lib/api'
import type { LayoutContext } from '@/components/layout/AppLayout'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { EmptyState } from '@/components/EmptyState'
import { Avatar } from '@/components/ui/avatar'
import { Notice } from '@/components/ui/notice'
import { PageHeader } from '@/components/PageHeader'
import { useLatest } from '@/hooks/useLatest'
import { formatDateTime, statusTone } from '@/lib/utils'

const REQUIRED = ['pages_show_list', 'pages_manage_posts', 'pages_read_engagement', 'pages_manage_metadata']

function scopesOf(account: any): string[] {
  try {
    const parsed = JSON.parse(account?.scopes || '[]')
    return Array.isArray(parsed) ? parsed.filter((s) => typeof s === 'string') : []
  } catch {
    return []
  }
}

export default function AccountsPage() {
  const { refreshKey, setRefreshing } = useOutletContext<LayoutContext>()
  const [accounts, setAccounts] = useState<any[]>([])
  const [name, setName] = useState('')
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [attempt, setAttempt] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [metaStatus, setMetaStatus] = useState<MetaStatus | null>(null)
  const navigate = useNavigate()
  const latest = useLatest()
  const connecting = attempt !== null

  async function load() {
    const isLatest = latest()
    setLoading(true)
    setRefreshing(true)
    try {
      const [a, m] = await Promise.all([api.accounts(), api.metaAuthStatus().catch(() => null)])
      if (!isLatest()) return
      setAccounts(a)
      setMetaStatus(m)
      setLoadError(null)
    } catch (e: any) {
      if (isLatest()) setLoadError(e.message || 'Failed to load accounts')
    } finally {
      if (isLatest()) { setLoading(false); setRefreshing(false) }
    }
  }

  useEffect(() => { load() }, [refreshKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // Follow this login attempt itself. The account may still show its old "expired" status.
  useEffect(() => {
    if (!attempt) return
    let alive = true
    const started = Date.now()
    const finish = async (ok: boolean, text: string) => {
      setAttempt(null)
      await load()
      if (ok) { setNotice(text); setError(null) } else { setNotice(null); setError(text) }
    }
    const timer = setInterval(async () => {
      try {
        const result = await api.metaLoginAttempt(attempt)
        if (!alive) return
        if (result.status === 'success') await finish(true, result.message || 'Account connected. Authorized Pages have been synchronized.')
        else if (result.status !== 'pending') await finish(false, result.message || 'Meta login did not finish. Try again.')
        else if (Date.now() - started > 10 * 60_000) await finish(false, 'Meta login took too long. Try again.')
      } catch { /* The next check may work. */ }
    }, 2000)
    return () => { alive = false; clearInterval(timer) }
  }, [attempt]) // eslint-disable-line react-hooks/exhaustive-deps

  async function createAccount() {
    if (!name.trim()) return
    setBusyId('new')
    try {
      await api.createAccount(name.trim())
      setName('')
      await load()
      setNotice('Account record created. You can connect it with Meta OAuth now.')
    } catch (e: any) {
      setError(e.message)
    } finally {
      setBusyId(null)
    }
  }

  async function removeAccount(account: any) {
    const id = account.id
    const text = `Delete "${account.accountName}" from SuperReel?\n\nThis also erases its Pages (${account._count?.pages ?? 0}), scheduled posts, automation tasks and publishing history on this PC. You cannot undo it.\n\nPosts already on Facebook stay there.`
    if (!confirm(text)) return
    setBusyId(id)
    setError(null)
    try {
      await api.deleteAccount(id)
      await load()
      setNotice(`"${account.accountName}" was deleted from SuperReel.`)
    } catch (e: any) {
      setError(e.message)
    } finally {
      setBusyId(null)
    }
  }

  async function connect(accountId?: string) {
    if (!metaStatus?.configured) {
      navigate('/settings')
      return
    }
    setAttempt('')
    setError(null)
    setNotice(null)
    try {
      const result = await api.metaLogin(
        accountId ? { accountId } : { accountName: `Meta Account ${new Date().toISOString().slice(0, 10)}` }
      )
      if (window.desktop?.openExternal) {
        const res = await window.desktop.openExternal(result.url)
        if (!res.ok) window.open(result.url, '_blank', 'noopener,noreferrer')
      } else {
        window.open(result.url, '_blank', 'noopener,noreferrer')
      }
      setAttempt(result.state)
    } catch (e: any) {
      setAttempt(null)
      setError(e.message || 'Failed to start Meta login')
    }
  }

  async function sync(id: string) {
    setBusyId(id)
    setError(null)
    try {
      const res = await api.syncAccount(id)
      setNotice(`Synchronized ${res.count} authorized Page(s).`)
      await load()
    } catch (e: any) {
      await load()
      setError(e.message || 'Page sync failed')
    } finally {
      setBusyId(null)
    }
  }

  async function disconnect(id: string) {
    if (!confirm('Disconnect this account locally? Encrypted tokens will be cleared. This does not revoke tokens on Facebook.')) return
    setBusyId(id)
    try {
      await api.disconnectAccount(id)
      setNotice('Account disconnected locally. You can revoke the app in your Meta account settings if needed.')
      await load()
    } catch (e: any) {
      setError(e.message)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Accounts" subtitle="Connect multiple authorized Facebook accounts. No passwords are stored by this app.">
        <Button onClick={() => connect()} disabled={!metaStatus || connecting}>
          <Link2 className="h-4 w-4" />{connecting ? 'Waiting for Meta...' : metaStatus && !metaStatus.configured ? 'Set up Meta to connect' : 'Connect with Meta'}
        </Button>
      </PageHeader>

      {loadError && <Notice tone="danger">{loadError}</Notice>}
      {error && <Notice tone="danger" onDismiss={() => setError(null)}>{error}</Notice>}
      {notice && <Notice tone="success" onDismiss={() => setNotice(null)}>{notice}</Notice>}
      {connecting && (
        <Notice tone="info">
          <p className="font-medium">Finish the login in your browser.</p>
          <p className="mt-0.5 text-muted-foreground">SuperReel continues by itself when Meta says you are done.</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => setAttempt(null)}>Stop waiting</Button>
        </Notice>
      )}

      <div className="grid gap-6 xl:grid-cols-[1.35fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Connected Facebook accounts</CardTitle>
            <CardDescription>Each account manages its own encrypted authorization and Pages. No account or Page limit is hardcoded.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex gap-2">
              <Input
                placeholder="Add account label (e.g. Main Business Account)"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && createAccount()}
              />
              <Button onClick={createAccount} disabled={busyId === 'new' || !name.trim()}>
                <Plus className="h-4 w-4" /> Add
              </Button>
            </div>

            {loading && <p className="text-sm text-muted-foreground">Loading accounts...</p>}

            {!loading && accounts.length === 0 && (
              <EmptyState
                title="No accounts yet"
                description="Connect with Meta OAuth, or add a local account label first. Only connect accounts you own or are authorized to manage."
                action={<Button onClick={() => connect()} disabled={!metaStatus || connecting}><Link2 className="h-4 w-4" />{metaStatus && !metaStatus.configured ? 'Set up Meta to connect' : 'Connect with Meta'}</Button>}
              />
            )}

            <div className="space-y-3">
              {accounts.map((a) => {
                const scopes = scopesOf(a)
                const missing = REQUIRED.filter((s) => !scopes.includes(s))
                const connected = a.connectionStatus === 'connected'
                return (
                  <div key={a.id} className="rounded-lg border bg-background/30 p-4">
                    <div className="flex flex-wrap items-start gap-4">
                      <Avatar name={a.accountName} className="h-10 w-10" />
                      <div className="min-w-[260px] flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-medium text-foreground truncate">{a.accountName}</p>
                          <Badge tone={statusTone(a.connectionStatus)}>{a.connectionStatus}</Badge>
                        </div>
                        <p className="text-xs text-muted-foreground mt-1">
                          {a._count?.pages ?? 0} pages · {a._count?.browserSessions ?? 0} browser sessions · Added {formatDateTime(a.createdAt)}
                        </p>
                        <div className="flex items-center gap-3 flex-wrap mt-2 text-[11px] text-muted-foreground">
                          <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3 shrink-0" />Token expires: {a.tokenExpiresAt ? formatDateTime(a.tokenExpiresAt) : 'not connected'}</span>
                          <span>Last sync: {formatDateTime(a.lastSyncedAt)}</span>
                        </div>
                        {a.lastErrorMessage && (
                          <p className="mt-2 text-xs text-warning-text inline-flex items-start gap-1">
                            <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />{a.lastErrorMessage}
                          </p>
                        )}
                        {connected && missing.length > 0 && (
                          <p className="mt-2 text-xs text-warning-text inline-flex items-start gap-1">
                            <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                            Missing permissions: {missing.join(', ')}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button variant="outline" size="sm" onClick={() => connect(a.id)} disabled={!metaStatus?.configured || connecting} title="Reconnect with Meta OAuth">
                          <Link2 className="h-4 w-4" /> {connected ? 'Reconnect' : 'Connect'}
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => sync(a.id)} disabled={!connected || busyId === a.id} title="Refresh authorized Page information">
                          <RefreshCw className="h-4 w-4" /> Sync
                        </Button>
                        {connected && (
                          <Button variant="outline" size="sm" onClick={() => disconnect(a.id)} disabled={busyId === a.id} title="Disconnect locally">
                            <Unlink className="h-4 w-4" /> Disconnect
                          </Button>
                        )}
                        <Button variant="ghost" size="icon" onClick={() => removeAccount(a)} disabled={busyId === a.id} title="Delete local record" aria-label={`Delete ${a.accountName}`}>
                          <Trash2 className="h-4 w-4 text-muted-foreground" />
                        </Button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Meta connection status</CardTitle>
            <CardDescription>Official OAuth and Graph API integration.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className={`rounded-lg border p-4 ${metaStatus?.configured ? 'border-emerald-500/20 bg-emerald-500/5' : 'border-amber-500/20 bg-amber-500/5'}`}>
              <div className="flex items-center gap-2">
                <Shield className={`h-4 w-4 ${metaStatus?.configured ? 'text-success-text' : 'text-warning-text'}`} />
                <p className="text-sm font-medium">{metaStatus?.configured ? 'Credentials detected' : 'Configuration needed'}</p>
              </div>
              <p className="text-sm text-muted-foreground mt-2">{metaStatus?.message || 'Checking...'}</p>
            </div>

            <div className="space-y-2 text-sm">
              <p className="font-medium text-foreground">How authorization works</p>
              <ul className="list-disc pl-5 space-y-1 text-muted-foreground">
                <li>Meta OAuth opens in your browser; you complete login and verification there.</li>
                <li>SuperReel stores only encrypted tokens — never passwords.</li>
                <li>Authorized Pages are synced with their own encrypted Page tokens.</li>
                <li>Disconnect clears local tokens; revoke the app in Meta settings if desired.</li>
              </ul>
            </div>

            <div className="space-y-2 text-sm">
              <p className="font-medium text-foreground">Requested permissions</p>
              <div className="flex flex-wrap gap-2">
                {(metaStatus?.requiredScopes || REQUIRED).map((s) => (
                  <Badge key={s} tone="muted">{s}</Badge>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">Some permissions require Meta App Review. Missing scopes are shown per account after connection.</p>
            </div>

            <Link to="/settings" className="block text-sm text-info-text hover:underline">{metaStatus?.configured ? 'Change the Meta app in Settings' : 'Add your Meta app ID and secret in Settings'}</Link>

            <a
              href="https://developers.facebook.com/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
            >
              Open Meta Developer Portal <ExternalLink className="h-3 w-3" />
            </a>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
