import { useEffect, useState } from 'react'
import { Link, useNavigate, useOutletContext } from 'react-router-dom'
import { ArrowRight, CalendarClock, Check, CheckCircle2, Circle, Clapperboard, FolderOpen, Image as ImageIcon, Link2, Monitor, Settings } from 'lucide-react'
import { api, type MetaStatus } from '@/lib/api'
import { StatStrip } from '@/components/StatStrip'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { ContentTypeTag } from '@/components/ContentTypeTag'
import { EmptyState } from '@/components/EmptyState'
import { PageHeader } from '@/components/PageHeader'
import { useLatest } from '@/hooks/useLatest'
import { formatDateTime, formatNumber, pageNames, statusLabel, statusTone } from '@/lib/utils'
import type { LayoutContext } from '@/components/layout/AppLayout'

const PAGE_FOR: Record<string, string> = { reel: '/reels', picture: '/posts', story: '/stories' }

export default function DashboardPage() {
  const { refreshKey, setRefreshing } = useOutletContext<LayoutContext>()
  const navigate = useNavigate()
  const latest = useLatest()
  const [stats, setStats] = useState<any>(null)
  const [meta, setMeta] = useState<MetaStatus | null>(null)
  const [scheduler, setScheduler] = useState<{ running: boolean } | null>(null)
  const [accounts, setAccounts] = useState<any[]>([])
  const [error, setError] = useState<string | null>(null)

  async function load(quiet = false) {
    const isLatest = latest()
    if (!quiet) setRefreshing(true)
    try {
      const [s, m, st, a] = await Promise.all([api.dashboardStats(), api.metaAuthStatus().catch(() => null), api.scheduleState().catch(() => null), api.accounts()])
      if (!isLatest()) return
      setStats(s)
      setMeta(m)
      setScheduler(st)
      setAccounts(a)
      setError(null)
    } catch (e: any) {
      if (isLatest()) setError(e.message || 'Failed to load dashboard')
    } finally {
      if (isLatest()) setRefreshing(false)
    }
  }

  useEffect(() => { void load() }, [refreshKey]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) void load(true) }, 30_000)
    return () => clearInterval(timer)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const t = stats?.totals
  const connected = accounts.some((a) => a.connectionStatus === 'connected')
  const steps = [
    { done: !!meta?.configured, label: 'Add your Meta app ID and secret', to: '/settings', action: 'Open Settings' },
    { done: connected, label: 'Connect a Facebook account', to: '/accounts', action: 'Open Accounts' },
    { done: !!t?.mediaFiles, label: 'Add a video or picture', to: '/media', action: 'Open Media Library' }
  ]
  const nextStep = steps.find((s) => !s.done)
  const attention: any[] = stats?.attention || []
  const attentionTotal = (t?.failedJobs || 0) + (t?.needsVerification || 0) + (t?.manualAction || 0)
  const allClear = stats && !attentionTotal && !t.awaitingApproval && !t.taskProblems

  return (
    <div className="space-y-6">
      <PageHeader title="Control Center" subtitle="Manage Facebook accounts, Pages, media, and publishing from one place.">
        <Button variant="outline" onClick={() => navigate('/scheduler')}><CalendarClock className="h-4 w-4" />Open calendar</Button>
        <Button onClick={() => navigate('/accounts')}><Link2 className="h-4 w-4" />Connect account</Button>
      </PageHeader>

      {error && <Notice tone="danger">{error}</Notice>}

      {stats && nextStep && (
        <Card data-testid="setup-checklist">
          <CardHeader>
            <CardTitle>Finish setting up</CardTitle>
            <CardDescription>{steps.filter((s) => s.done).length} of {steps.length} steps done. After these you can publish.</CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="divide-y">
              {steps.map((s) => (
                <li key={s.label} className="flex flex-wrap items-center gap-3 py-2.5 text-sm first:pt-0 last:pb-0">
                  {s.done ? <Check className="h-4 w-4 text-success-text" aria-hidden /> : <Circle className="h-4 w-4 text-muted-foreground" aria-hidden />}
                  <span className={`flex-1 ${s.done ? 'text-muted-foreground' : 'font-medium'}`}>{s.label}{s.done && <span className="sr-only"> (done)</span>}</span>
                  {!s.done && <Button size="sm" variant={s === nextStep ? 'default' : 'outline'} onClick={() => navigate(s.to)}>{s.action}</Button>}
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      )}

      {allClear && !nextStep && <Notice tone="success">Nothing needs your attention.</Notice>}

      {stats && !allClear && (
        <Card data-testid="needs-attention" className="border-amber-500/40">
          <CardHeader>
            <CardTitle>Needs your attention</CardTitle>
            <CardDescription>
              {[
                t.failedJobs && `${formatNumber(t.failedJobs)} failed`,
                t.needsVerification && `${formatNumber(t.needsVerification)} to check on Facebook`,
                t.manualAction && `${formatNumber(t.manualAction)} to post yourself`,
                t.awaitingApproval && `${formatNumber(t.awaitingApproval)} waiting for approval`,
                t.taskProblems && `${formatNumber(t.taskProblems)} automation task${t.taskProblems === 1 ? '' : 's'} failed`
              ].filter(Boolean).join(', ')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y">
              {t.awaitingApproval > 0 && <AttentionLink to="/automation" text={`${t.awaitingApproval} automation run${t.awaitingApproval === 1 ? '' : 's'} waiting for your approval`} action="Review" />}
              {t.taskProblems > 0 && <AttentionLink to="/automation" text={`${t.taskProblems} automation task${t.taskProblems === 1 ? '' : 's'} stopped after a failure`} action="Open Automation" />}
              {attention.map((job) => {
                const problem = job.items.find((i: any) => i.errorMessage && ['Failed', 'Needs Verification'].includes(i.status))
                return (
                  <li key={job.id} className="flex flex-wrap items-start gap-3 py-3 first:pt-0 last:pb-0">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <ContentTypeTag type={job.contentType} />
                        <Badge tone={statusTone(job.status)}>{statusLabel(job.status)}</Badge>
                        <span className="text-xs text-muted-foreground">{formatDateTime(job.scheduledAt || job.updatedAt)}</span>
                      </div>
                      <p className="truncate text-sm font-medium">{pageNames(job.items)}{job.caption && <span className="font-normal text-muted-foreground"> · {job.caption}</span>}</p>
                      {problem && <p className="line-clamp-2 max-w-[75ch] text-xs text-muted-foreground">{problem.errorMessage}</p>}
                    </div>
                    <Button size="sm" variant="outline" onClick={() => navigate(job.createdBy === 'automation' ? '/automation' : PAGE_FOR[job.contentType])}>{job.status === 'Failed' ? 'Fix' : 'Open'}</Button>
                  </li>
                )
              })}
            </ul>
            {attentionTotal > attention.length && <p className="pt-3 text-xs text-muted-foreground">Showing the latest {attention.length} of {formatNumber(attentionTotal)}.</p>}
          </CardContent>
        </Card>
      )}

      <div className="space-y-3">
        <StatStrip stats={[
          { label: 'Scheduled Posts', value: t?.scheduled, note: `${formatNumber(t?.upcoming)} upcoming` },
          { label: 'Published Posts', value: t?.published, note: 'All time, per Page' },
          { label: 'Failed attempts', value: t?.failed, note: 'All time, in history' },
          { label: 'Scheduled failed', value: t?.scheduledFailed, note: 'Not fixed yet', alert: 'danger' }
        ]} />
        <StatStrip stats={[
          { label: 'Facebook Accounts', value: t?.accounts },
          { label: 'Connected Pages', value: t?.pages },
          { label: 'Media Files', value: t?.mediaFiles, note: `${formatNumber(t?.videos)} videos, ${formatNumber(t?.pictures)} pictures` },
          { label: 'Browser Sessions', value: t?.browserSessions }
        ]} />
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Upcoming scheduled posts</CardTitle>
            <CardDescription>The next posts in the queue.</CardDescription>
          </CardHeader>
          <CardContent>
            {!stats && !error && <p className="text-sm text-muted-foreground">Loading...</p>}
            {stats && !stats.upcomingPosts.length && (
              <EmptyState icon={CalendarClock} title="No scheduled posts" description="Schedule a Reel, picture post, or Story to see it here." action={<Button variant="outline" size="sm" onClick={() => navigate('/scheduler')}>Schedule a post</Button>} />
            )}
            <ul className="divide-y">
              {stats?.upcomingPosts?.map((job: any) => (
                <Row key={job.id} type={job.contentType} title={pageNames(job.items)} detail={`${formatDateTime(job.scheduledAt)} · ${job.account?.accountName || 'Unknown account'}`} status={job.status} />
              ))}
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Recent publishing activity</CardTitle>
            <CardDescription>Latest results across Pages.</CardDescription>
          </CardHeader>
          <CardContent>
            {!stats && !error && <p className="text-sm text-muted-foreground">Loading...</p>}
            {stats && !stats.recentHistory.length && <EmptyState title="No publishing activity yet" description="Once you publish or schedule content, recent results will appear here." />}
            <ul className="divide-y">
              {stats?.recentHistory?.map((item: any) => (
                <Row key={item.id} type={item.contentType} title={item.page?.pageName || 'Deleted Page'} detail={[formatDateTime(item.publishedAt), item.media?.filename].filter(Boolean).join(' · ')} status={item.status} />
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader><CardTitle>Quick actions</CardTitle></CardHeader>
          <CardContent className="grid gap-2 sm:grid-cols-2">
            {[
              { to: '/reels', label: 'Publish a Reel', icon: Clapperboard },
              { to: '/posts', label: 'Publish pictures', icon: ImageIcon },
              { to: '/media', label: 'Add media', icon: FolderOpen },
              { to: '/browser', label: 'Open Browser Manager', icon: Monitor }
            ].map(({ to, label, icon: Icon }) => (
              <Link key={to} to={to} className="group flex items-center gap-3 rounded-md border px-3 py-2.5 text-sm font-medium transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Icon className="h-4 w-4 text-muted-foreground" aria-hidden />{label}
                <ArrowRight className="ml-auto h-4 w-4 text-muted-foreground" aria-hidden />
              </Link>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>System status</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <StatusRow label="Local service" value={error ? 'Unavailable' : stats ? 'Running' : 'Checking'} tone={error ? 'danger' : stats ? 'success' : 'muted'} />
            <StatusRow label="Meta app" value={meta?.configured ? 'Configured' : 'Needs setup'} tone={meta?.configured ? 'success' : 'warning'} />
            <StatusRow label="Scheduler and automation" value={scheduler ? (scheduler.running ? 'Running' : 'Stopped') : 'Unknown'} tone={scheduler ? (scheduler.running ? 'success' : 'danger') : 'muted'} />
            <StatusRow label="Active automation tasks" value={formatNumber(t?.activeTasks)} tone="muted" />
            <Button variant="outline" className="mt-1 w-full" onClick={() => navigate('/settings')}><Settings className="h-4 w-4" />Open settings</Button>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function AttentionLink({ to, text, action }: { to: string; text: string; action: string }) {
  const navigate = useNavigate()
  return (
    <li className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
      <CheckCircle2 className="h-4 w-4 text-warning-text" aria-hidden />
      <p className="min-w-0 flex-1 text-sm font-medium">{text}</p>
      <Button size="sm" variant="outline" onClick={() => navigate(to)}>{action}</Button>
    </li>
  )
}

function Row({ type, title, detail, status }: { type: string; title: string; detail: string; status: string }) {
  return (
    <li className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{title}</p>
        <p className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground"><ContentTypeTag type={type} /><span className="truncate">{detail}</span></p>
      </div>
      <Badge tone={statusTone(status)}>{statusLabel(status)}</Badge>
    </li>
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
