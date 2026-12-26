import { useEffect, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import {
  Users, Flag, Monitor, FolderOpen, Clapperboard, Image as ImageIcon, CalendarClock,
  CheckCircle2, XCircle, Clock, ArrowUpRight, Activity, PlayCircle
} from 'lucide-react'
import { api } from '@/lib/api'
import { StatCard } from '@/components/StatCard'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatDateTime, formatNumber, statusTone } from '@/lib/utils'
import type { LayoutContext } from '@/components/layout/AppLayout'
import { EmptyState } from '@/components/EmptyState'

type DashboardStats = {
  totals: {
    accounts: number
    pages: number
    browserSessions: number
    mediaFiles: number
    videos: number
    pictures: number
    scheduled: number
    published: number
    failed: number
    upcoming: number
    scheduledFailed?: number
  }
  recentHistory: any[]
  upcomingPosts: any[]
}

export default function DashboardPage() {
  const { refreshKey, setRefreshing } = useOutletContext<LayoutContext>()
  const [stats, setStats] = useState<DashboardStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [metaStatus, setMetaStatus] = useState<{ configured: boolean; message: string } | null>(null)

  async function load() {
    setLoading(true)
    setError(null)
    setRefreshing(true)
    try {
      const [s, m] = await Promise.all([api.dashboardStats(), api.metaAuthStatus().catch(() => null)])
      setStats(s)
      setMetaStatus(m)
    } catch (e: any) {
      setError(e.message || 'Failed to load dashboard')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  useEffect(() => { load() }, [refreshKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const t = stats?.totals

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div>
          <h2 className="page-title">Control Center</h2>
          <p className="page-subtitle">Manage Facebook accounts, Pages, media, and publishing from one place.</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={load}>Refresh overview</Button>
          <Button variant="outline" onClick={() => (window.location.hash = '#/scheduler')}>
            <CalendarClock className="h-4 w-4 mr-2" /> Open calendar
          </Button>
          <Button onClick={() => (window.location.hash = '#/accounts')}>
            Connect account <ArrowUpRight className="h-4 w-4 ml-1" />
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {error} — make sure the local backend is running (it starts automatically with the desktop app).
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard title="Facebook Accounts" value={formatNumber(t?.accounts)} icon={Users} tone="primary" subtitle="Connected records" />
        <StatCard title="Connected Pages" value={formatNumber(t?.pages)} icon={Flag} tone="primary" subtitle="Across all accounts" />
        <StatCard title="Browser Sessions" value={formatNumber(t?.browserSessions)} icon={Monitor} tone="muted" subtitle="Managed sessions" />
        <StatCard title="Media Files" value={formatNumber(t?.mediaFiles)} icon={FolderOpen} tone="muted" subtitle={`${formatNumber(t?.videos)} videos / ${formatNumber(t?.pictures)} pictures`} />
        <StatCard title="Scheduled Posts" value={formatNumber(t?.scheduled)} icon={CalendarClock} tone="warning" subtitle={`${formatNumber(t?.upcoming)} upcoming`} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard title="Published Posts" value={formatNumber(t?.published)} icon={CheckCircle2} tone="success" subtitle="Total published" />
        <StatCard title="Failed Posts" value={formatNumber(t?.failed)} icon={XCircle} tone="danger" subtitle="Needs review" />
        <StatCard title="Scheduled failed" value={formatNumber(t?.scheduledFailed)} icon={CalendarClock} tone="danger" subtitle="Failed scheduled jobs" />
        <StatCard title="Videos" value={formatNumber(t?.videos)} icon={Clapperboard} tone="muted" subtitle="In media library" />
        <StatCard title="Pictures" value={formatNumber(t?.pictures)} icon={ImageIcon} tone="muted" subtitle="In media library" />
      </div>

      {metaStatus && (
        <Card className={metaStatus.configured ? 'border-emerald-500/20 bg-emerald-500/5' : 'border-amber-500/20 bg-amber-500/5'}>
          <CardContent className="p-4 flex items-start gap-3">
            <div className={`mt-0.5 h-8 w-8 rounded-md flex items-center justify-center ${metaStatus.configured ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-400'}`}>
              <Activity className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">
                {metaStatus.configured ? 'Meta credentials detected' : 'Meta setup required for real publishing'}
              </p>
              <p className="text-sm text-muted-foreground mt-0.5">{metaStatus.message}</p>
              {!metaStatus.configured && (
                <p className="text-xs text-muted-foreground mt-2">
                  Configure <code className="px-1 py-0.5 rounded bg-background/60">META_APP_ID</code> and <code className="px-1 py-0.5 rounded bg-background/60">META_APP_SECRET</code> in <code className="px-1 py-0.5 rounded bg-background/60">.env</code>. OAuth is active; Graph publishing is added in a later phase.
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle>Recent publishing activity</CardTitle>
              <CardDescription>Latest publishing outcomes across Pages.</CardDescription>
            </div>
            <Badge tone="muted">{stats?.recentHistory?.length || 0} items</Badge>
          </CardHeader>
          <CardContent>
            {loading && <p className="text-sm text-muted-foreground">Loading...</p>}
            {!loading && (stats?.recentHistory?.length || 0) === 0 && (
              <EmptyState
                title="No publishing activity yet"
                description="Once you publish or schedule content, recent results will appear here."
              />
            )}
            <div className="space-y-3">
              {stats?.recentHistory?.map((item: any) => (
                <div key={item.id} className="flex items-center gap-3 rounded-lg border bg-background/30 p-3">
                  <div className="h-9 w-9 rounded-md bg-muted flex items-center justify-center text-muted-foreground">
                    {item.contentType === 'reel' ? <Clapperboard className="h-4 w-4" /> : <ImageIcon className="h-4 w-4" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium truncate text-foreground">
                      {item.page?.pageName || 'Unknown page'}
                      <span className="text-muted-foreground font-normal"> · {item.page?.account?.accountName || 'Unknown account'}</span>
                    </p>
                    <p className="text-xs text-muted-foreground truncate">
                      {item.contentType} {item.media?.filename ? `· ${item.media.filename}` : ''} · {formatDateTime(item.publishedAt)}
                    </p>
                  </div>
                  <Badge tone={statusTone(item.status)}>{item.status}</Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle>Upcoming scheduled posts</CardTitle>
              <CardDescription>Next tasks in the publishing queue.</CardDescription>
            </div>
            <Badge tone="muted">{stats?.upcomingPosts?.length || 0} items</Badge>
          </CardHeader>
          <CardContent>
            {loading && <p className="text-sm text-muted-foreground">Loading...</p>}
            {!loading && (stats?.upcomingPosts?.length || 0) === 0 && (
              <EmptyState
                title="No scheduled posts"
                description="Schedule a Reel, picture post, or Story to see upcoming publishing tasks here."
              />
            )}
            <div className="space-y-3">
              {stats?.upcomingPosts?.map((item: any) => (
                <div key={item.id} className="flex items-center gap-3 rounded-lg border bg-background/30 p-3">
                  <div className="h-9 w-9 rounded-md bg-amber-500/10 flex items-center justify-center text-amber-400">
                    <Clock className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium truncate text-foreground">
                      {item.page?.pageName || 'Unknown page'}
                      <span className="text-muted-foreground font-normal"> · {item.contentType}</span>
                    </p>
                    <p className="text-xs text-muted-foreground truncate">
                      {formatDateTime(item.scheduledAt)} · {item.page?.account?.accountName || 'Unknown account'}
                    </p>
                  </div>
                  <Badge tone={statusTone(item.status)}>{item.status}</Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle>Quick actions</CardTitle>
            <CardDescription>Common workflows for day-to-day management.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <ActionButton icon={Users} label="Manage accounts" desc="Connect and review accounts" href="#/accounts" />
            <ActionButton icon={Flag} label="View Pages" desc="See Pages per account" href="#/pages" />
            <ActionButton icon={FolderOpen} label="Open media library" desc="Import and organize media" href="#/media" />
            <ActionButton icon={Clapperboard} label="Create Reel task" desc="Prepare a Reel workflow" href="#/reels" />
            <ActionButton icon={CalendarClock} label="Open scheduler" desc="Review scheduled posts" href="#/scheduler" />
            <ActionButton icon={Monitor} label="Browser manager" desc="Manage sessions and tabs" href="#/browser" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>System status</CardTitle>
            <CardDescription>Local app services.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <StatusRow label="Desktop shell" value="Running" tone="success" />
            <StatusRow label="Local backend" value={error ? 'Unavailable' : 'Running'} tone={error ? 'danger' : 'success'} />
            <StatusRow label="SQLite database" value="Configured" tone="success" />
            <StatusRow label="Meta OAuth" value={metaStatus?.configured ? 'Configured' : 'Needs setup'} tone={metaStatus?.configured ? 'success' : 'warning'} />
            <StatusRow label="Automation engine" value="Phase 6 (planned)" tone="muted" />
            <div className="pt-2">
              <Button variant="outline" className="w-full" onClick={() => (window.location.hash = '#/settings')}>
                <PlayCircle className="h-4 w-4 mr-2" /> Open settings
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function ActionButton({ icon: Icon, label, desc, href }: { icon: any; label: string; desc: string; href: string }) {
  return (
    <a
      href={href}
      className="group rounded-lg border bg-background/30 p-4 hover:bg-accent/60 hover:border-primary/30 transition-colors text-left"
    >
      <div className="flex items-center gap-3">
        <div className="h-9 w-9 rounded-md bg-primary/10 text-primary flex items-center justify-center border border-primary/20">
          <Icon className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">{label}</p>
          <p className="text-xs text-muted-foreground truncate">{desc}</p>
        </div>
      </div>
    </a>
  )
}

function StatusRow({ label, value, tone }: { label: string; value: string; tone: 'success' | 'warning' | 'danger' | 'muted' }) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <Badge tone={tone}>{value}</Badge>
    </div>
  )
}
