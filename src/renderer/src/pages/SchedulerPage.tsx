import { useEffect, useMemo, useRef, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import { addDays, addMonths, addWeeks, endOfMonth, endOfWeek, format, isSameDay, isSameMonth, startOfDay, startOfMonth, startOfWeek } from 'date-fns'
import { ChevronLeft, ChevronRight, Clock3, Edit2, Plus, RotateCcw, Send, XCircle } from 'lucide-react'
import { api } from '@/lib/api'
import type { LayoutContext } from '@/components/layout/AppLayout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Notice, type NoticeTone } from '@/components/ui/notice'
import { Select, Textarea } from '@/components/ui/field'
import { ContentTypeTag, contentTypeClass } from '@/components/ContentTypeTag'
import { PageHeader } from '@/components/PageHeader'
import { PublishItems, describeResult } from '@/components/publishing/PublishItems'
import { ZonedTimeHint } from '@/components/ZonedTimeHint'
import { useLatest } from '@/hooks/useLatest'
import { DEFAULT_TIMEZONE, formatInZone, timezoneOptions, toZonedInput } from '@/lib/zonedTime'
import { formatDateTime, pageNames, statusLabel, statusTone } from '@/lib/utils'

type ViewMode = 'day' | 'week' | 'month'
type Message = { tone: NoticeTone; text: string }
type ContentType = 'reel' | 'picture' | 'story'

const NO_FILTER = { status: 'all', contentType: 'all', accountId: 'all', pageId: 'all', q: '' }
const EMPTY_FORM = { accountId: '', pageIds: [] as string[], contentType: 'reel' as ContentType, mediaIds: [] as string[], caption: '', hashtags: '', scheduledAt: '', timezone: DEFAULT_TIMEZONE }

/** The same rules the backend applies, so the editor never opens for a job it would refuse. */
function canEdit(job: any) {
  return job.createdBy !== 'automation'
    && ['Scheduled', 'Failed', 'Requires Manual Action', 'Draft', 'Ready'].includes(job.status)
    && !job.items?.some((i: any) => ['Published', 'Needs Verification'].includes(i.status))
}
const canCancel = (job: any) => ['Scheduled', 'Failed', 'Requires Manual Action', 'Draft', 'Ready'].includes(job.status)
const canRetry = (job: any) => job.contentType !== 'story' && job.createdBy !== 'automation' && job.items?.some((i: any) => i.status === 'Failed')
const day = (d: Date) => format(d, 'yyyy-MM-dd')

export default function SchedulerPage() {
  const { refreshKey, setRefreshing } = useOutletContext<LayoutContext>()
  const latest = useLatest()
  const [jobs, setJobs] = useState<any[]>([])
  const [upcoming, setUpcoming] = useState<any[]>([])
  const [drafts, setDrafts] = useState<any[]>([])
  const [problems, setProblems] = useState<any[]>([])
  const [accounts, setAccounts] = useState<any[]>([])
  const [pages, setPages] = useState<any[]>([])
  const [media, setMedia] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [formMessage, setFormMessage] = useState<Message | null>(null)
  const [message, setMessage] = useState<Message | null>(null)
  const [view, setView] = useState<ViewMode>('month')
  const [cursor, setCursor] = useState(new Date())
  const [filter, setFilter] = useState(NO_FILTER)
  const [editing, setEditing] = useState<any>(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [defaultZone, setDefaultZone] = useState(DEFAULT_TIMEZONE)
  const [focusId, setFocusId] = useState<string | null>(null)
  const started = useRef(false)
  const formRef = useRef<HTMLDivElement>(null)

  const range = useMemo(() => {
    if (view === 'day') return { start: startOfDay(cursor), end: startOfDay(cursor) }
    if (view === 'week') return { start: startOfWeek(cursor, { weekStartsOn: 1 }), end: endOfWeek(cursor, { weekStartsOn: 1 }) }
    return { start: startOfWeek(startOfMonth(cursor), { weekStartsOn: 1 }), end: endOfWeek(endOfMonth(cursor), { weekStartsOn: 1 }) }
  }, [view, cursor])
  const from = day(range.start)
  const to = day(range.end)

  async function load() {
    const isLatest = latest()
    setLoading(true)
    setRefreshing(true)
    try {
      const [inRange, next, draftRows, failed, unsure, a, p, m, settings, shared] = await Promise.all([
        api.schedule({ from, to }),
        api.schedule({ status: 'Scheduled' }),
        api.schedule({ status: 'Draft' }),
        api.schedule({ status: 'Failed' }),
        api.schedule({ status: 'Needs Verification' }),
        api.accounts(),
        api.pages(),
        api.mediaFiles(),
        api.settings().catch(() => ({} as Record<string, string>)),
        api.selectedPages().catch(() => [] as string[])
      ])
      if (!isLatest()) return
      setJobs(inRange)
      setUpcoming(next)
      setDrafts(draftRows)
      setProblems([...unsure, ...failed.reverse()])
      setAccounts(a)
      setPages(p)
      setMedia(m)
      setLoadError(null)
      if (!started.current) {
        started.current = true
        const zone = settings.timezone || DEFAULT_TIMEZONE
        const chosen = p.filter((x) => shared.includes(x.id))
        const accountId = chosen[0]?.accountId || a.find((x) => x.connectionStatus === 'connected')?.id || a[0]?.id || ''
        setDefaultZone(zone)
        setForm((f) => ({ ...f, timezone: zone, accountId, pageIds: chosen.filter((x) => x.accountId === accountId).map((x) => x.id) }))
      }
    } catch (e: any) {
      if (isLatest()) setLoadError(e.message || 'Failed to load scheduler')
    } finally {
      if (isLatest()) { setLoading(false); setRefreshing(false) }
    }
  }
  useEffect(() => { void load() }, [refreshKey, from, to]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!focusId) return
    document.getElementById(`job-${focusId}`)?.scrollIntoView({ block: 'center' })
  }, [focusId])

  const accountPages = useMemo(() => pages.filter((p) => p.accountId === form.accountId), [pages, form.accountId])
  const visibleMedia = useMemo(() => media.filter((m) => form.contentType === 'reel' ? m.mediaType === 'video' : form.contentType === 'picture' ? m.mediaType === 'image' : true), [media, form.contentType])

  const shownJobs = useMemo(() => jobs.filter((j) =>
    (filter.status === 'all' || j.status === filter.status) &&
    (filter.contentType === 'all' || j.contentType === filter.contentType) &&
    (filter.accountId === 'all' || j.accountId === filter.accountId) &&
    (filter.pageId === 'all' || j.items?.some((i: any) => i.pageId === filter.pageId)) &&
    (!filter.q || `${j.caption || ''} ${j.hashtags || ''} ${j.lastError || ''} ${j.account?.accountName || ''} ${pageNames(j.items)}`.toLowerCase().includes(filter.q.toLowerCase()))
  ), [jobs, filter])
  const filtering = JSON.stringify(filter) !== JSON.stringify(NO_FILTER)

  const days = useMemo(() => {
    const out: Date[] = []
    for (let d = range.start; d <= range.end; d = addDays(d, 1)) out.push(d)
    return out
  }, [range])

  function resetForm() {
    setEditing(null)
    setForm((f) => ({ ...EMPTY_FORM, accountId: f.accountId || accounts[0]?.id || '', timezone: defaultZone }))
  }

  function startEdit(job: any) {
    const timezone = job.timezone || defaultZone
    setEditing(job)
    setFormMessage(null)
    setForm({
      accountId: job.accountId,
      pageIds: (job.items || []).map((i: any) => i.pageId),
      contentType: job.contentType,
      mediaIds: (job.media || []).map((m: any) => m.mediaId),
      caption: job.caption || '',
      hashtags: job.hashtags || '',
      scheduledAt: toZonedInput(job.scheduledAt, timezone),
      timezone
    })
    formRef.current?.scrollIntoView({ block: 'start' })
  }

  function togglePage(id: string) {
    setForm((f) => ({ ...f, pageIds: f.pageIds.includes(id) ? f.pageIds.filter((x) => x !== id) : [...f.pageIds, id] }))
  }
  function toggleMedia(id: string) {
    setForm((f) => ({ ...f, mediaIds: f.mediaIds.includes(id) ? f.mediaIds.filter((x) => x !== id) : f.contentType === 'picture' ? [...f.mediaIds, id].slice(0, 10) : [id] }))
  }

  async function submit(mode: 'draft' | 'schedule') {
    setBusy('save')
    setFormMessage(null)
    try {
      // The backend reads this wall-clock time in form.timezone.
      const payload = { ...form, mode, scheduledAt: form.scheduledAt || null }
      const saved = editing ? await api.updateSchedule(editing.id, payload) : await api.createSchedule(payload)
      const when = saved?.scheduledAt && mode === 'schedule' ? ` It is set for ${formatInZone(saved.scheduledAt, saved.timezone || form.timezone)} (${saved.timezone || form.timezone}).` : ''
      setFormMessage({ tone: 'success', text: `${mode === 'draft' ? 'Draft saved.' : editing ? 'Scheduled post updated.' : 'Post scheduled.'}${when}` })
      resetForm()
      await load()
    } catch (e: any) {
      setFormMessage({ tone: 'danger', text: e.message || 'Failed to save schedule' })
    } finally {
      setBusy(null)
    }
  }

  async function act(key: string, run: () => Promise<any>, done: (result: any) => Message) {
    setBusy(key)
    setMessage(null)
    try {
      setMessage(done(await run()))
    } catch (e: any) {
      setMessage({ tone: 'danger', text: e.message || 'That did not work.' })
    }
    await load()
    setBusy(null)
  }

  function cancelJob(job: any) {
    const question = job.createdBy === 'automation'
      ? `Cancel this automation run for ${pageNames(job.items)}?`
      : `Cancel this ${job.status === 'Draft' ? 'draft' : 'scheduled post'} for ${pageNames(job.items)}?`
    if (!window.confirm(question)) return
    if (editing?.id === job.id) resetForm()
    void act(`cancel:${job.id}`, () => api.cancelSchedule(job.id), () => ({ tone: 'success', text: job.status === 'Draft' ? 'Draft cancelled.' : 'Scheduled post cancelled.' }))
  }
  function publishDraft(job: any) {
    if (!window.confirm(`Publish this ${job.contentType} now to ${pageNames(job.items)}?`)) return
    void act(`publish:${job.id}`, () => api.publishJobNow(job.id, true), describeResult)
  }
  function retry(job: any) {
    if (!window.confirm(`Publish again to ${pageNames(job.items.filter((i: any) => i.status === 'Failed'))}? Pages that already have the post are skipped.`)) return
    void act(`retry:${job.id}`, () => api.retryPublishJob(job.id, true), describeResult)
  }

  function openJob(job: any) {
    if (canEdit(job)) startEdit(job)
    else { setFocusId(null); setTimeout(() => setFocusId(job.id), 0) }
  }

  const step = (n: number) => setCursor(view === 'month' ? addMonths(cursor, n) : view === 'week' ? addWeeks(cursor, n) : addDays(cursor, n))
  const rangeLabel = view === 'month' ? format(cursor, 'MMMM yyyy') : view === 'week' ? `${format(range.start, 'MMM d')} - ${format(range.end, 'MMM d, yyyy')}` : format(cursor, 'EEEE, MMM d, yyyy')
  const nextUp = upcoming.filter((j) => new Date(j.scheduledAt) >= new Date()).slice(0, 8)

  function renderActions(job: any) {
    return (
      <div className="flex flex-wrap gap-2">
        {canRetry(job) && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => retry(job)}><RotateCcw className="h-3.5 w-3.5" />{busy === `retry:${job.id}` ? 'Retrying...' : 'Retry failed'}</Button>}
        {job.status === 'Draft' && job.contentType !== 'story' && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => publishDraft(job)}><Send className="h-3.5 w-3.5" />{busy === `publish:${job.id}` ? 'Publishing...' : 'Publish now'}</Button>}
        {canEdit(job) && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => startEdit(job)}><Edit2 className="h-3.5 w-3.5" />Edit</Button>}
        {canCancel(job) && <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => cancelJob(job)}><XCircle className="h-3.5 w-3.5" />Cancel</Button>}
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Scheduler" subtitle={<>Schedule Reels, picture posts, and Story workflows. Default timezone: <span className="font-medium text-foreground">{defaultZone}</span>.</>}>
        <Button variant="outline" onClick={() => act('run', () => api.runDueSchedule(), (r) => ({ tone: 'success', text: `Checked for due posts. Processed: ${r.processed || 0}.` }))} disabled={!!busy}>
          <Clock3 className="h-4 w-4" />{busy === 'run' ? 'Running...' : 'Run due now'}
        </Button>
      </PageHeader>
      {loadError && <Notice tone="danger">{loadError}</Notice>}
      {message && <Notice tone={message.tone} onDismiss={() => setMessage(null)}>{message.text}</Notice>}

      <div ref={formRef} className="grid scroll-mt-4 items-start gap-6 xl:grid-cols-[1.1fr_0.9fr]">
        <Card>
          <CardHeader>
            <CardTitle>{editing ? (editing.status === 'Draft' ? 'Edit draft' : 'Edit scheduled post') : 'Create scheduled post'}</CardTitle>
            <CardDescription>Select account, Pages, media, caption, and a future date and time. SuperReel must be open when the post is due.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm"><span className="text-muted-foreground">Account</span>
                <Select className="mt-1" value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value, pageIds: [] })}>
                  <option value="">Select account...</option>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.accountName} ({a.connectionStatus})</option>)}
                </Select>
              </label>
              <label className="text-sm"><span className="text-muted-foreground">Content type</span>
                <Select className="mt-1" value={form.contentType} onChange={(e) => setForm({ ...form, contentType: e.target.value as ContentType, mediaIds: [] })}>
                  <option value="reel">Reel</option><option value="picture">Picture post</option><option value="story">Story (manual workflow)</option>
                </Select>
              </label>
            </div>
            <fieldset>
              <legend className="mb-2 text-sm text-muted-foreground">Pages</legend>
              <div className="max-h-40 space-y-2 overflow-auto p-0.5 pr-1">
                {!loading && accountPages.length === 0 && <p className="text-sm text-muted-foreground">No Pages for this account.</p>}
                {accountPages.map((p) => (
                  <label key={p.id} className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 ${form.pageIds.includes(p.id) ? 'border-primary/50 bg-primary/5' : 'hover:bg-accent/40'}`}>
                    <input type="checkbox" checked={form.pageIds.includes(p.id)} onChange={() => togglePage(p.id)} />
                    <span className="flex-1 truncate text-sm">{p.pageName}</span>
                    <Badge tone={statusTone(p.connectionStatus)}>{p.connectionStatus}</Badge>
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className="mb-2 text-sm text-muted-foreground">Media ({form.contentType === 'picture' ? 'select 1 to 10 images' : 'select 1'})</legend>
              <div className="grid max-h-44 gap-2 overflow-auto p-0.5 pr-1 sm:grid-cols-2">
                {visibleMedia.map((m) => (
                  <button type="button" key={m.id} aria-pressed={form.mediaIds.includes(m.id)} onClick={() => toggleMedia(m.id)} className={`rounded-lg border p-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${form.mediaIds.includes(m.id) ? 'border-primary bg-primary/10' : 'hover:bg-accent/40'}`}>
                    <div className="truncate text-xs font-medium">{m.filename}</div>
                    <div className="text-[11px] text-muted-foreground">{m.mediaType} · {(m.fileSize / 1024 / 1024).toFixed(2)} MB</div>
                  </button>
                ))}
                {!loading && visibleMedia.length === 0 && <p className="text-sm text-muted-foreground">No compatible media found.</p>}
              </div>
            </fieldset>
            <label className="block text-sm"><span className="text-muted-foreground">Caption</span><Textarea className="mt-1" value={form.caption} onChange={(e) => setForm({ ...form, caption: e.target.value })} placeholder="Write a caption..." /></label>
            <label className="block text-sm"><span className="text-muted-foreground">Hashtags</span><Input className="mt-1" value={form.hashtags} onChange={(e) => setForm({ ...form, hashtags: e.target.value })} placeholder="#superreel" /></label>
            <div className="space-y-2">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm"><span className="text-muted-foreground">Date and time</span><Input className="mt-1" type="datetime-local" value={form.scheduledAt} onChange={(e) => setForm({ ...form, scheduledAt: e.target.value })} /></label>
                <label className="text-sm"><span className="text-muted-foreground">In timezone</span>
                  <Select className="mt-1" value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })}>
                    {timezoneOptions(form.timezone).map((tz) => <option key={tz} value={tz}>{tz}</option>)}
                  </Select>
                </label>
              </div>
              <ZonedTimeHint value={form.scheduledAt} timezone={form.timezone} verb={form.contentType === 'story' ? 'Reminds you' : 'Publishes'} />
            </div>
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => submit('schedule')} disabled={!!busy}>{!editing && <Plus className="h-4 w-4" />}{busy === 'save' ? 'Saving...' : editing && editing.status !== 'Draft' ? 'Update schedule' : 'Schedule post'}</Button>
                {(!editing || editing.status === 'Draft') && <Button variant="outline" onClick={() => submit('draft')} disabled={!!busy}>Save draft</Button>}
                {editing && <Button variant="ghost" onClick={() => { resetForm(); setFormMessage(null) }} disabled={!!busy}>Cancel edit</Button>}
              </div>
              {formMessage && <Notice tone={formMessage.tone} onDismiss={() => setFormMessage(null)}>{formMessage.text}</Notice>}
              <p className="text-xs text-muted-foreground">Publishing uses the official Meta Graph API only. A scheduled Story is a reminder for you to post it yourself.</p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Needs attention and upcoming</CardTitle><CardDescription>Problems first, then drafts and the next posts.</CardDescription></CardHeader>
          <CardContent className="space-y-5">
            <SideList title="Problems" empty="Nothing needs your attention." loading={loading} jobs={problems} actions={renderActions} />
            <SideList title="Drafts" empty="No drafts." loading={loading} jobs={drafts} actions={renderActions} />
            <SideList title="Upcoming" empty="No upcoming scheduled posts." loading={loading} jobs={nextUp} />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex-row flex-wrap items-start justify-between gap-4 space-y-0">
          <div>
            <CardTitle>Calendar</CardTitle>
            <CardDescription className="mt-1.5">Times here follow this PC's clock.</CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex overflow-hidden rounded-md border border-input" role="group" aria-label="View">
              {(['day', 'week', 'month'] as ViewMode[]).map((v) => <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={`px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${view === v ? 'bg-primary text-primary-foreground' : 'bg-background hover:bg-accent'}`}>{v[0].toUpperCase() + v.slice(1)}</button>)}
            </div>
            <Button variant="outline" size="sm" onClick={() => setCursor(new Date())}>Today</Button>
            <Button variant="outline" size="icon" aria-label={`Previous ${view}`} title={`Previous ${view}`} onClick={() => step(-1)}><ChevronLeft className="h-4 w-4" /></Button>
            <div className="min-w-[180px] text-center text-sm font-medium" aria-live="polite">{rangeLabel}</div>
            <Button variant="outline" size="icon" aria-label={`Next ${view}`} title={`Next ${view}`} onClick={() => step(1)}><ChevronRight className="h-4 w-4" /></Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Input className="w-56" aria-label="Search posts" placeholder="Search..." value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} />
            <Select className="w-auto" aria-label="Status" value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value })}>
              <option value="all">All statuses</option>
              {['Scheduled', 'Draft', 'Published', 'Failed', 'Needs Verification', 'Requires Manual Action', 'Manual Completed', 'Cancelled'].map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
            </Select>
            <Select className="w-auto" aria-label="Type" value={filter.contentType} onChange={(e) => setFilter({ ...filter, contentType: e.target.value })}><option value="all">All types</option><option value="reel">Reel</option><option value="picture">Picture</option><option value="story">Story</option></Select>
            <Select className="w-auto max-w-[200px]" aria-label="Account" value={filter.accountId} onChange={(e) => setFilter({ ...filter, accountId: e.target.value, pageId: 'all' })}><option value="all">All accounts</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.accountName}</option>)}</Select>
            <Select className="w-auto max-w-[200px]" aria-label="Page" value={filter.pageId} onChange={(e) => setFilter({ ...filter, pageId: e.target.value })}><option value="all">All pages</option>{pages.filter((p) => filter.accountId === 'all' || p.accountId === filter.accountId).map((p) => <option key={p.id} value={p.id}>{p.pageName}</option>)}</Select>
            {filtering && <Button variant="ghost" onClick={() => setFilter(NO_FILTER)}>Clear filters</Button>}
          </div>

          <div className={`grid gap-2 ${view === 'day' ? 'grid-cols-1' : 'grid-cols-7'}`}>
            {view !== 'day' && ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="px-2 py-1 text-xs font-medium text-muted-foreground">{d}</div>)}
            {days.map((d) => {
              const dayJobs = shownJobs.filter((j) => j.scheduledAt && isSameDay(new Date(j.scheduledAt), d))
              const max = view === 'month' ? 3 : 20
              const today = isSameDay(d, new Date())
              return (
                <div key={d.toISOString()} className={`min-h-[112px] min-w-0 rounded-lg border p-2 ${view === 'month' && !isSameMonth(d, cursor) ? 'bg-muted/40' : ''} ${today ? 'border-primary' : ''}`}>
                  <div className={`mb-2 text-xs font-medium ${today ? 'text-info-text' : view === 'month' && !isSameMonth(d, cursor) ? 'text-muted-foreground' : ''}`}>{format(d, view === 'day' ? 'EEEE, MMM d' : 'd')}{today && ' · today'}</div>
                  <div className="space-y-1">
                    {dayJobs.slice(0, max).map((j) => (
                      <button key={j.id} type="button" onClick={() => openJob(j)} title={canEdit(j) ? 'Edit this post' : 'Show the result below'} className={`w-full rounded border px-1.5 py-1 text-left text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${contentTypeClass(j.contentType)}`}>
                        <span className="flex items-center justify-between gap-1 font-medium"><span>{j.contentType}</span><span className="tabular-nums">{format(new Date(j.scheduledAt), 'HH:mm')}</span></span>
                        <span className="block truncate text-foreground">{pageNames(j.items)}</span>
                        <span className={`block truncate ${j.status === 'Failed' ? 'font-medium text-danger-text' : 'text-muted-foreground'}`}>{statusLabel(j.status)}</span>
                      </button>
                    ))}
                    {dayJobs.length > max && <button type="button" className="rounded text-[11px] text-info-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => { setCursor(d); setView('day') }}>+{dayJobs.length - max} more</button>}
                  </div>
                </div>
              )
            })}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Scheduled items</CardTitle><CardDescription>Posts in the dates shown above, with the result for each Page.</CardDescription></CardHeader>
        <CardContent>
          {shownJobs.length === 0 && !loading && <p className="text-sm text-muted-foreground">No scheduled posts in this view.</p>}
          <div className="divide-y">
            {shownJobs.map((j) => (
              <div key={j.id} id={`job-${j.id}`} data-testid="schedule-item" className={`space-y-2 py-4 first:pt-0 last:pb-0 ${focusId === j.id ? 'bg-primary/5' : ''}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <ContentTypeTag type={j.contentType} />
                      <Badge tone={statusTone(j.status)}>{statusLabel(j.status)}</Badge>
                      {j.createdBy === 'automation' && <Badge tone="muted">automation</Badge>}
                      <span className="text-xs text-muted-foreground">{formatInZone(j.scheduledAt, j.timezone || defaultZone)} ({j.timezone || defaultZone})</span>
                    </div>
                    <div className="truncate text-sm font-medium">{j.account?.accountName || 'Account'} · {pageNames(j.items)}</div>
                    {j.caption && <div className="line-clamp-2 text-xs text-muted-foreground">{j.caption}</div>}
                    {j.createdBy === 'automation' && j.status === 'Scheduled' && <div className="text-xs text-muted-foreground">Made by an automation task. Change it on the Automation page.</div>}
                  </div>
                  {renderActions(j)}
                </div>
                {j.items?.some((i: any) => !['Scheduled', 'Draft', 'Ready', 'Cancelled'].includes(i.status)) && (
                  <PublishItems jobId={j.id} items={j.items} onChanged={() => void load()} onError={(text) => setMessage({ tone: 'danger', text })} />
                )}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

/** The reason from the Page itself says more than the job's summary. */
function problemText(job: any): string {
  const item = job.items?.find((i: any) => i.errorMessage && ['Failed', 'Needs Verification'].includes(i.status))
  return item ? `${item.page?.pageName || 'Page'}: ${item.errorMessage}` : job.lastError || ''
}

function SideList({ title, empty, loading, jobs, actions }: { title: string; empty: string; loading: boolean; jobs: any[]; actions?: (job: any) => React.ReactNode }) {
  return (
    <section>
      <h4 className="mb-2 text-sm font-medium">{title}{jobs.length > 0 && <span className="ml-1.5 font-normal text-muted-foreground">{jobs.length}</span>}</h4>
      {!loading && jobs.length === 0 && <p className="text-sm text-muted-foreground">{empty}</p>}
      {jobs.length > 0 && (
        <ul className="max-h-72 divide-y overflow-auto rounded-md border">
          {jobs.slice(0, 20).map((j) => (
            <li key={j.id} className="space-y-1.5 px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <ContentTypeTag type={j.contentType} />
                <Badge tone={statusTone(j.status)}>{statusLabel(j.status)}</Badge>
                <span className="text-xs text-muted-foreground">{j.scheduledAt ? formatDateTime(j.scheduledAt) : 'No time chosen'}</span>
              </div>
              <div className="truncate text-xs font-medium">{pageNames(j.items)}</div>
              {problemText(j) && <div className={`line-clamp-3 text-xs ${j.status === 'Failed' ? 'text-danger-text' : 'text-muted-foreground'}`}>{problemText(j)}</div>}
              {actions?.(j)}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
