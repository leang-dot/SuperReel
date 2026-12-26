import { useEffect, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import type { LayoutContext } from '@/components/layout/AppLayout'
import { Copy, ExternalLink, Save } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Notice, type NoticeTone } from '@/components/ui/notice'
import { Select } from '@/components/ui/field'
import { useUpdate } from '@/hooks/useUpdate'
import { PageHeader } from '@/components/PageHeader'
import { timezoneOptions } from '@/lib/zonedTime'
import { api, type MetaStatus } from '@/lib/api'
import { useTheme } from '@/components/theme-provider'

type RuntimePaths = {
  mode: 'development' | 'packaged'
  userDataDir: string
  dataDir: string
  databasePath: string
  mediaRoot: string
  browserProfilesRoot: string
  logsDir: string
  port?: number | null
  version?: string
}

type Message = { tone: NoticeTone; text: string }

export default function SettingsPage() {
  const { theme, setTheme } = useTheme()
  const update = useUpdate()
  const { refreshKey } = useOutletContext<LayoutContext>()
  const [timezone, setTimezone] = useState('Asia/Phnom_Penh')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<Message | null>(null)
  const [metaMessage, setMetaMessage] = useState<Message | null>(null)
  const [metaBusy, setMetaBusy] = useState(false)
  const [appId, setAppId] = useState('')
  const [appSecret, setAppSecret] = useState('')
  const [copied, setCopied] = useState(false)
  const [metaStatus, setMetaStatus] = useState<MetaStatus | null>(null)
  const [version, setVersion] = useState<string>('')
  const [runtime, setRuntime] = useState<RuntimePaths | null>(null)

  useEffect(() => {
    api.settings().then((s) => {
      setTimezone(s.timezone || 'Asia/Phnom_Penh')
    }).catch(() => {})
    api.metaAuthStatus().then((m) => { setMetaStatus(m); setAppId((typed) => typed || (m.source === 'app' ? m.appId : '')) }).catch(() => {})
    window.desktop?.getVersion().then(setVersion).catch(() => {})
    api.runtime().then(setRuntime).catch(() => {
      window.desktop?.getRuntimePaths?.().then(setRuntime).catch(() => {})
    })
  }, [refreshKey])

  async function saveMeta() {
    setMetaBusy(true)
    setMetaMessage(null)
    try {
      await api.saveMetaCredentials(appId.trim(), appSecret.trim())
      setAppSecret('')
      setMetaStatus(await api.metaAuthStatus())
      setMetaMessage({ tone: 'success', text: 'Meta accepted these credentials. You can connect a Facebook account now.' })
    } catch (e: any) {
      setMetaMessage({ tone: 'danger', text: e.message || 'Could not save the credentials.' })
    } finally {
      setMetaBusy(false)
    }
  }

  async function removeMeta() {
    if (!window.confirm('Remove the saved Meta app? You cannot connect or reconnect accounts until you add one again.')) return
    setMetaBusy(true)
    try {
      await api.clearMetaCredentials()
      setAppId('')
      setMetaStatus(await api.metaAuthStatus())
      setMetaMessage({ tone: 'info', text: 'Meta app removed from SuperReel.' })
    } catch (e: any) {
      setMetaMessage({ tone: 'danger', text: e.message || 'Could not remove the credentials.' })
    } finally {
      setMetaBusy(false)
    }
  }

  async function copyRedirect() {
    try {
      await navigator.clipboard.writeText(metaStatus?.redirectUri || '')
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setMetaMessage({ tone: 'warning', text: 'Could not copy. Select the address and copy it yourself.' })
    }
  }

  async function save() {
    setSaving(true)
    setMessage(null)
    try {
      await api.updateSetting('timezone', timezone)
      await api.updateSetting('theme', theme)
      setMessage({ tone: 'success', text: 'Settings saved.' })
    } catch (e: any) {
      setMessage({ tone: 'danger', text: e.message || 'Failed to save settings' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" subtitle="Configure local app behavior and integration credentials." />

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>General</CardTitle>
            <CardDescription>Default app preferences.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <p className="text-sm font-medium">Theme</p>
              <div className="flex gap-2">
                <Button variant={theme === 'dark' ? 'default' : 'outline'} aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}>Dark</Button>
                <Button variant={theme === 'light' ? 'default' : 'outline'} aria-pressed={theme === 'light'} onClick={() => setTheme('light')}>Light</Button>
              </div>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="default-timezone">Default timezone</label>
              <Select id="default-timezone" value={timezone} onChange={(e) => setTimezone(e.target.value)}>
                {timezoneOptions(timezone).map((tz) => <option key={tz} value={tz}>{tz}</option>)}
              </Select>
              <p className="text-xs text-muted-foreground">New scheduled posts and automation tasks start with this timezone.</p>
            </div>
            <Button onClick={save} disabled={saving}><Save className="h-4 w-4" />{saving ? 'Saving...' : 'Save settings'}</Button>
            {message && <Notice tone={message.tone} onDismiss={() => setMessage(null)}>{message.text}</Notice>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Meta / Facebook integration</CardTitle>
            <CardDescription>SuperReel needs your own Meta app to connect Facebook accounts and publish.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge tone={metaStatus?.configured ? 'success' : 'warning'}>{metaStatus ? (metaStatus.configured ? 'Configured' : 'Not configured') : 'Checking'}</Badge>
              {metaStatus?.source === 'app' && <span className="text-muted-foreground">App ID {metaStatus.appId}</span>}
            </div>

            {metaStatus?.source === 'environment' ? (
              <p className="text-sm text-muted-foreground">These credentials come from environment variables (<code>META_APP_ID</code>, <code>META_APP_SECRET</code>), so they cannot be changed here. Remove the variables and restart SuperReel to manage them in the app.</p>
            ) : (
              <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void saveMeta() }}>
                <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
                  <li>Create an app at <a className="inline-flex items-center gap-1 text-info-text hover:underline" href="https://developers.facebook.com/apps/" target="_blank" rel="noreferrer">Meta for Developers <ExternalLink className="h-3 w-3" aria-hidden /></a> and add Facebook Login.</li>
                  <li>Add the redirect address below to the app's valid OAuth redirect URIs.</li>
                  <li>Copy the App ID and App secret from the app's basic settings.</li>
                </ol>
                <div className="space-y-1">
                  <p className="text-sm font-medium">Redirect address</p>
                  <div className="flex items-center gap-2">
                    <code className="min-w-0 flex-1 break-all rounded-md border bg-muted px-3 py-2 text-xs">{metaStatus?.redirectUri || '...'}</code>
                    <Button type="button" variant="outline" size="sm" onClick={copyRedirect} disabled={!metaStatus?.redirectUri}><Copy className="h-4 w-4" />{copied ? 'Copied' : 'Copy'}</Button>
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="text-sm font-medium" htmlFor="meta-app-id">App ID</label>
                  <Input id="meta-app-id" data-testid="meta-app-id" inputMode="numeric" autoComplete="off" value={appId} onChange={(e) => setAppId(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <label className="text-sm font-medium" htmlFor="meta-app-secret">App secret</label>
                  <Input id="meta-app-secret" data-testid="meta-app-secret" type="password" autoComplete="off" value={appSecret} onChange={(e) => setAppSecret(e.target.value)} placeholder={metaStatus?.source === 'app' ? 'Saved. Enter a new one to replace it' : ''} />
                  <p className="text-xs text-muted-foreground">Stored encrypted on this PC. It is only sent to Meta.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" data-testid="meta-save" disabled={metaBusy || !appId.trim() || !appSecret.trim()}>{metaBusy ? 'Testing with Meta...' : 'Test and save'}</Button>
                  {metaStatus?.source === 'app' && <Button type="button" variant="ghost" onClick={removeMeta} disabled={metaBusy}>Remove</Button>}
                </div>
              </form>
            )}
            {metaMessage && <Notice tone={metaMessage.tone} data-testid="meta-message" onDismiss={() => setMetaMessage(null)}>{metaMessage.text}</Notice>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Security & compliance</CardTitle>
            <CardDescription>Built-in safety rules.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="text-sm text-muted-foreground space-y-2 list-disc pl-5">
              <li>No Facebook passwords are stored. OAuth tokens only (encrypted at rest when configured).</li>
              <li>No CAPTCHA/2FA bypass, no cookie theft, no stealth/fingerprinting evasion.</li>
              <li>No fake engagement automation (likes/comments/views).</li>
              <li>Publishing actions require explicit user configuration/confirmation.</li>
              <li>Account sessions are isolated; tokens can be disconnected.</li>
              <li>Use only for accounts/Pages you own or are authorized to manage.</li>
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Storage & diagnostics</CardTitle>
            <CardDescription>Local app data and runtime paths.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <Row label="App version" value={runtime?.version || version || 'dev'} />
            {update && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
                <p role="status" data-testid="update-status" className={update.status === 'error' ? 'text-danger-text' : 'text-muted-foreground'}>
                  {update.status === 'unsupported' ? 'Updates work in the installed app only.'
                    : update.status === 'checking' ? 'Checking for updates...'
                    : update.status === 'latest' ? 'You have the latest version.'
                    : update.status === 'error' ? update.message
                    : update.latest ? `Version ${update.latest} is ready. Use the bar at the top.`
                    : 'SuperReel looks for updates by itself.'}
                </p>
                <Button size="sm" variant="outline" data-testid="update-check" disabled={!['idle', 'latest', 'error'].includes(update.status)} onClick={() => void window.desktop?.checkForUpdates()}>Check for updates</Button>
              </div>
            )}
            <Row label="Mode" value={runtime?.mode || (version ? 'packaged' : 'development')} />
            <Row label="User data" value={runtime?.userDataDir || 'App data folder'} />
            <Row label="Database" value={runtime?.databasePath || 'SQLite (managed by app)'} />
            <Row label="Media storage" value={runtime?.mediaRoot || (runtime?.mode === 'packaged' ? '%AppData%/SuperReel/Media' : './Media')} />
            <Row label="Browser profiles" value={runtime?.browserProfilesRoot || (runtime?.mode === 'packaged' ? '%AppData%/SuperReel/BrowserProfiles' : './BrowserProfiles')} />
            <Row label="Logs" value={runtime?.logsDir || 'App data logs folder'} />
            <Row label="Backend" value={`Local Express on 127.0.0.1:${runtime?.port || 4310} (auto-selected port)`} />
            <div className="space-y-2 pt-2 text-xs text-muted-foreground">
              <p>Production data is stored in your Windows user AppData folder (not inside the install directory). Back up the SuperReel AppData folder before major changes. Automatic backups are created before database migrations, and existing data is never reset. Meta publishing requires a configured Meta Developer App and approved permissions.</p>
              <p>Accounts, publishing, scheduling, automation, and analytics are active in this release. Meta Insights sync uses official Graph APIs and reports unavailable metrics explicitly. Story auto-publishing is manual-only.</p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-1 border-b border-border/50 last:border-0">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 break-all text-right font-medium text-foreground">{value}</span>
    </div>
  )
}
