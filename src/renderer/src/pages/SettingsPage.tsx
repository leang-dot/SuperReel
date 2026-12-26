import { useEffect, useState } from 'react'
import { Save, FolderCog, Shield, Globe, KeyRound, Info } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { api } from '@/lib/api'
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

export default function SettingsPage() {
  const { theme, setTheme } = useTheme()
  const [settings, setSettings] = useState<Record<string, string>>({})
  const [timezone, setTimezone] = useState('Asia/Phnom_Penh')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [metaStatus, setMetaStatus] = useState<{ configured: boolean; message: string } | null>(null)
  const [version, setVersion] = useState<string>('')
  const [runtime, setRuntime] = useState<RuntimePaths | null>(null)

  useEffect(() => {
    api.settings().then((s) => {
      setSettings(s)
      setTimezone(s.timezone || 'Asia/Phnom_Penh')
    }).catch(() => {})
    api.metaAuthStatus().then(setMetaStatus).catch(() => {})
    window.desktop?.getVersion().then(setVersion).catch(() => {})
    api.runtime().then(setRuntime).catch(() => {
      window.desktop?.getRuntimePaths?.().then(setRuntime).catch(() => {})
    })
  }, [])

  async function save() {
    setSaving(true)
    setMessage(null)
    try {
      await api.updateSetting('timezone', timezone)
      await api.updateSetting('theme', theme)
      setMessage('Settings saved.')
    } catch (e: any) {
      setMessage(e.message || 'Failed to save settings')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="page-title">Settings</h2>
        <p className="page-subtitle">Configure local app behavior and integration credentials.</p>
      </div>

      {message && <div className="rounded-lg border border-primary/20 bg-primary/5 px-4 py-3 text-sm text-foreground">{message}</div>}

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Globe className="h-4 w-4" /> General</CardTitle>
            <CardDescription>Default app preferences.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">Theme</label>
              <div className="flex gap-2">
                <Button variant={theme === 'dark' ? 'default' : 'outline'} onClick={() => setTheme('dark')}>Dark</Button>
                <Button variant={theme === 'light' ? 'default' : 'outline'} onClick={() => setTheme('light')}>Light</Button>
              </div>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Default timezone</label>
              <Input value={timezone} onChange={(e) => setTimezone(e.target.value)} placeholder="Asia/Phnom_Penh" />
              <p className="text-xs text-muted-foreground">Used for scheduling defaults. Asia/Phnom_Penh is recommended for this project.</p>
            </div>
            <Button onClick={save} disabled={saving}><Save className="h-4 w-4 mr-2" />{saving ? 'Saving...' : 'Save settings'}</Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><KeyRound className="h-4 w-4" /> Meta / Facebook integration</CardTitle>
            <CardDescription>Configure official Meta app credentials for OAuth and Graph API.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className={`rounded-lg border p-4 ${metaStatus?.configured ? 'border-emerald-500/20 bg-emerald-500/5' : 'border-amber-500/20 bg-amber-500/5'}`}>
              <div className="flex items-center gap-2">
                <Badge tone={metaStatus?.configured ? 'success' : 'warning'}>{metaStatus?.configured ? 'Configured' : 'Not configured'}</Badge>
              </div>
              <p className="text-sm text-muted-foreground mt-2">{metaStatus?.message || 'Checking...'}</p>
            </div>
            <div className="text-sm text-muted-foreground space-y-2">
              <p className="font-medium text-foreground">
                {runtime?.mode === 'packaged' ? 'Required environment variables for packaged installs' : 'Required in .env (development)'}
              </p>
              <div className="rounded-md border bg-background/40 p-3 font-mono text-xs space-y-1">
                <div>META_APP_ID=your_app_id</div>
                <div>META_APP_SECRET=your_app_secret</div>
                <div>META_REDIRECT_URI=http://localhost:4310/api/auth/meta/callback</div>
                <div>APP_ENCRYPTION_KEY=base64_32_byte_key</div>
              </div>
              <p>
                {runtime?.mode === 'packaged'
                  ? 'Packaged builds do not read a .env from the install directory. Launch SuperReel with these variables set in your environment (META_REDIRECT_URI must match your Meta app callback URL), then restart. Without them, Meta OAuth stays disabled instead of using fake credentials.'
                  : 'After setting credentials, restart the app. Real OAuth/Page sync/publishing workflows require an approved Meta Developer App with Page permissions.'}
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Shield className="h-4 w-4" /> Security & compliance</CardTitle>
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
            <CardTitle className="flex items-center gap-2"><FolderCog className="h-4 w-4" /> Storage & diagnostics</CardTitle>
            <CardDescription>Local app data and runtime paths.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <Row label="App version" value={runtime?.version || version || 'dev'} />
            <Row label="Mode" value={runtime?.mode || (version ? 'packaged' : 'development')} />
            <Row label="User data" value={runtime?.userDataDir || 'App data folder'} />
            <Row label="Database" value={runtime?.databasePath || 'SQLite (managed by app)'} />
            <Row label="Media storage" value={runtime?.mediaRoot || (runtime?.mode === 'packaged' ? '%AppData%/SuperReel/Media' : './Media')} />
            <Row label="Browser profiles" value={runtime?.browserProfilesRoot || (runtime?.mode === 'packaged' ? '%AppData%/SuperReel/BrowserProfiles' : './BrowserProfiles')} />
            <Row label="Logs" value={runtime?.logsDir || 'App data logs folder'} />
            <Row label="Backend" value={`Local Express on 127.0.0.1:${runtime?.port || 4310} (auto-selected port)`} />
            <div className="pt-2 text-xs text-muted-foreground flex items-start gap-2">
              <Info className="h-4 w-4 mt-0.5 shrink-0" />
              <p>Production data is stored in your Windows user AppData folder (not inside the install directory). Back up the SuperReel AppData folder before major changes. Automatic backups are created before database migrations, and existing data is never reset. Meta publishing requires a configured Meta Developer App and approved permissions.</p>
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
      <span className="text-muted-foreground">{label}</span>
      <span className="text-foreground font-medium text-right">{value}</span>
    </div>
  )
}
