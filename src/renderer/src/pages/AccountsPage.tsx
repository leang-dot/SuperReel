import { useEffect, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import {
  Plus, Trash2, RefreshCw, Link2, Shield, Users, Unlink, ExternalLink, Clock, AlertTriangle
} from 'lucide-react'
import { api } from '@/lib/api'
import type { LayoutContext } from '@/components/layout/AppLayout'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { EmptyState } from '@/components/EmptyState'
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
  const [connecting, setConnecting] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [metaStatus, setMetaStatus] = useState<{ configured: boolean; message: string; requiredScopes?: string[] } | null>(null)
  const [pendingConnectId, setPendingConnectId] = useState<string | null>(null)

  async function load() {
    setLoading(true)
    setError(null)
    setRefreshing(true)
    try {
      const [a, m] = await Promise.all([api.accounts(), api.metaAuthStatus().catch(() => null)])
      setAccounts(a)
      setMetaStatus(m)
    } catch (e: any) {
      setError(e.message || 'Failed to load accounts')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  useEffect(() => { load() }, [refreshKey]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!pendingConnectId) return
    let attempts = 0
    const timer = setInterval(async () => {
      attempts += 1
      try {
        const list = await api.accounts()
        setAccounts(list)
        const account = list.find((a: any) => a.id === pendingConnectId)
        if (account?.connectionStatus === 'connected') {
          clearInterval(timer)
          setPendingConnectId(null)
          setConnecting(false)
          setNotice(`${account.accountName} is connected. Authorized Pages have been synchronized.`)
          await load()
        } else if (account?.connectionStatus === 'error' || account?.connectionStatus === 'expired') {
          clearInterval(timer)
          setPendingConnectId(null)
          setConnecting(false)
          setError(account.lastErrorMessage || 'Meta connection failed. Check the account status.')
        } else if (attempts >= 60) {
          clearInterval(timer)
          setPendingConnectId(null)
          setConnecting(false)
          setNotice('Login is still pending. Return to this page when you have completed Meta authorization.')
        }
      } catch (e: any) {
        if (attempts >= 60) {
          clearInterval(timer)
          setPendingConnectId(null)
          setConnecting(false)
          setError(e.message || 'Failed while checking connection status')
        }
      }
    }, 3000)
    return () => clearInterval(timer)
  }, [pendingConnectId]) // eslint-disable-line react-hooks/exhaustive-deps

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

  async function removeAccount(id: string) {
    if (!confirm('Delete this account record and its local page records? This does not delete anything on Facebook.')) return
    setBusyId(id)
    try {
      await api.deleteAccount(id)
      await load()
    } catch (e: any) {
      setError(e.message)
    } finally {
      setBusyId(null)
    }
  }

  async function connect(accountId?: string) {
    if (!metaStatus?.configured) {
      setError('Configure META_APP_ID and META_APP_SECRET in .env, restart SuperReel, then connect.')
      return
    }
    setConnecting(true)
    setError(null)
    setNotice('Opening Meta login. Complete authorization in the browser window; SuperReel will refresh automatically.')
    try {
      const result = await api.metaLogin(
        accountId ? { accountId } : { accountName: `Meta Account ${new Date().toISOString().slice(0, 10)}` }
      )
      setPendingConnectId(result.accountId)
      if (window.desktop?.openExternal) {
        const res = await window.desktop.openExternal(result.url)
        if (!res.ok) window.open(result.url, '_blank', 'noopener,noreferrer')
      } else {
        window.open(result.url, '_blank', 'noopener,noreferrer')
      }
    } catch (e: any) {
      setConnecting(false)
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
      setError(e.message || 'Page sync failed')
      await load()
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
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div>
          <h2 className="page-title">Accounts</h2>
          <p className="page-subtitle">Connect multiple authorized Facebook accounts. No passwords are stored by this app.</p>
        </div>
        <Button onClick={() => connect()} disabled={!metaStatus?.configured || connecting}>
          <Link2 className="h-4 w-4 mr-2" />{connecting ? 'Waiting for Meta...' : 'Connect with Meta'}
        </Button>
      </div>

      {error && <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">{error}</div>}
      {notice && <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">{notice}</div>}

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
                <Plus className="h-4 w-4 mr-2" /> Add
              </Button>
              <Button variant="outline" onClick={load}><RefreshCw className="h-4 w-4" /></Button>
            </div>

            {loading && <p className="text-sm text-muted-foreground">Loading accounts...</p>}

            {!loading && accounts.length === 0 && (
              <EmptyState
                title="No accounts yet"
                description="Connect with Meta OAuth, or add a local account label first. Only connect accounts you own or are authorized to manage."
                action={<Button onClick={() => connect()} disabled={!metaStatus?.configured}><Link2 className="h-4 w-4 mr-2" />Connect with Meta</Button>}
              />
            )}

            <div className="space-y-3">
              {accounts.map((a) => {
                const scopes = scopesOf(a)
                const missing = REQUIRED.filter((s) => !scopes.includes(s))
                const connected = a.connectionStatus === 'connected'
                return (
                  <div key={a.id} className="rounded-lg border bg-background/30 p-4">
                    <div className="flex items-start gap-4">
                      <div className="h-10 w-10 rounded-full bg-primary/10 text-primary border border-primary/20 flex items-center justify-center font-semibold shrink-0">
                        {(a.accountName || 'A').slice(0, 1).toUpperCase()}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-medium text-foreground truncate">{a.accountName}</p>
                          <Badge tone={statusTone(a.connectionStatus)}>{a.connectionStatus}</Badge>
                        </div>
                        <p className="text-xs text-muted-foreground mt-1">
                          {a._count?.pages ?? 0} pages · {a._count?.browserSessions ?? 0} browser sessions · Added {formatDateTime(a.createdAt)}
                        </p>
                        <div className="flex items-center gap-3 flex-wrap mt-2 text-[11px] text-muted-foreground">
                          <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" />Token expires: {a.tokenExpiresAt ? formatDateTime(a.tokenExpiresAt) : 'not connected'}</span>
                          <span>Last sync: {formatDateTime(a.lastSyncedAt)}</span>
                        </div>
                        {a.lastErrorMessage && (
                          <p className="mt-2 text-xs text-amber-400 inline-flex items-start gap-1">
                            <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />{a.lastErrorMessage}
                          </p>
                        )}
                        {connected && missing.length > 0 && (
                          <p className="mt-2 text-xs text-amber-400 inline-flex items-start gap-1">
                            <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                            Missing permissions: {missing.join(', ')}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-2 max-w-[260px]">
                        <Button variant="outline" size="sm" onClick={() => connect(a.id)} disabled={!metaStatus?.configured || connecting} title="Reconnect with Meta OAuth">
                          <Link2 className="h-4 w-4 mr-1" /> {connected ? 'Reconnect' : 'Connect'}
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => sync(a.id)} disabled={!connected || busyId === a.id} title="Refresh authorized Page information">
                          <RefreshCw className="h-4 w-4 mr-1" /> Sync
                        </Button>
                        {connected && (
                          <Button variant="outline" size="sm" onClick={() => disconnect(a.id)} disabled={busyId === a.id} title="Disconnect locally">
                            <Unlink className="h-4 w-4 mr-1" /> Disconnect
                          </Button>
                        )}
                        <Button variant="ghost" size="icon" onClick={() => removeAccount(a.id)} disabled={busyId === a.id} title="Delete local record">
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
                <Shield className={`h-4 w-4 ${metaStatus?.configured ? 'text-emerald-400' : 'text-amber-400'}`} />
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

            <div className="rounded-lg border bg-background/40 p-3 text-xs text-muted-foreground space-y-1">
              <p className="font-medium text-foreground">Required .env values</p>
              <p><code>META_APP_ID</code></p>
              <p><code>META_APP_SECRET</code></p>
              <p><code>META_REDIRECT_URI=http://localhost:4310/api/auth/meta/callback</code></p>
              <p><code>APP_ENCRYPTION_KEY</code></p>
            </div>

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
