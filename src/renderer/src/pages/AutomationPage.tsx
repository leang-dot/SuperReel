import { useEffect, useMemo, useState } from 'react'
import { useLocation, useOutletContext } from 'react-router-dom'
import { Bot, CheckCircle2, FileVideo2, Pause, Play, RefreshCw, RotateCcw, Square, Trash2, XCircle } from 'lucide-react'
import { api } from '@/lib/api'
import type { LayoutContext } from '@/components/layout/AppLayout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { EmptyState } from '@/components/EmptyState'
import { Input } from '@/components/ui/input'
import { Select, Textarea } from '@/components/ui/field'
import { Notice, type NoticeTone } from '@/components/ui/notice'
import { PageHeader } from '@/components/PageHeader'
import { ZonedTimeHint } from '@/components/ZonedTimeHint'
import { PublishItems } from '@/components/publishing/PublishItems'
import { NOTIFICATIONS_CHANGED } from '@/components/layout/Topbar'
import { useLatest } from '@/hooks/useLatest'
import { DEFAULT_TIMEZONE, timezoneOptions, toZonedInput } from '@/lib/zonedTime'
import { formatDateTime, formatNumber, pageNames, statusLabel, statusTone } from '@/lib/utils'

type FormState = {
  name: string
  description: string
  accountId: string
  pageIds: string[]
  contentType: string
  mediaSelection: 'manual' | 'folder'
  mediaFolderId: string
  mediaIds: string[]
  caption: string
  hashtags: string
  scheduleType: 'one_time' | 'recurring'
  recurrence: string
  intervalMinutes: string
  timezone: string
  scheduledAt: string
  startAt: string
  endAt: string
  maxExecutions: string
  retryCount: string
  retryDelayMinutes: string
  requiresApproval: boolean
  enabled: boolean
}

const EMPTY_FORM: FormState = {
  name: '',
  description: '',
  accountId: '',
  pageIds: [],
  contentType: 'picture',
  mediaSelection: 'manual',
  mediaFolderId: '',
  mediaIds: [],
  caption: '',
  hashtags: '',
  scheduleType: 'one_time',
  recurrence: 'daily',
  intervalMinutes: '60',
  timezone: 'Asia/Phnom_Penh',
  scheduledAt: '',
  startAt: '',
  endAt: '',
  maxExecutions: '',
  retryCount: '0',
  retryDelayMinutes: '5',
  requiresApproval: false,
  enabled: true
}

type Message = { tone: NoticeTone; text: string }

const OPEN_RUN = ['pending', 'pending_approval', 'approved', 'running']

/** Only the buttons that make sense now. A finished task starts again; a paused one resumes. */
function actionsFor(task: any): TaskAction[] {
  if (task.status === 'active') return ['pause', 'stop']
  if (task.status === 'pending_approval') return ['pause', 'stop']
  if (task.status === 'paused') return ['resume', 'stop']
  return ['start']
}

type TaskAction = 'start' | 'pause' | 'resume' | 'stop'
const ACTIONS: Record<TaskAction, { label: string; done: string; icon: typeof Play }> = {
  start: { label: 'Start', done: 'Task started.', icon: Play },
  pause: { label: 'Pause', done: 'Task paused. It will not run until you resume it.', icon: Pause },
  resume: { label: 'Resume', done: 'Task resumed.', icon: RotateCcw },
  stop: { label: 'Stop', done: 'Task stopped.', icon: Square }
}

/** "1 of 2 Pages published", or null when nothing was sent. */
function outcome(execution: any): string | null {
  const items: any[] = execution.publishJob?.items || []
  if (!items.length || !['published', 'failed', 'cancelled'].includes(execution.status)) return null
  return `${items.filter((i) => i.status === 'Published').length} of ${items.length} Page${items.length === 1 ? '' : 's'} published`
}

function parseMediaIds(value?: string | null): string[] {
  if (!value) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}

function notificationTone(type: string) {
  if (type === 'publish_succeeded') return 'success' as const
  if (type === 'publish_failed' || type === 'task_stopped') return 'danger' as const
  if (type === 'approval_required' || type === 'retry_scheduled' || type === 'task_paused') return 'warning' as const
  return 'primary' as const
}

export default function AutomationPage() {
  const { refreshKey, setRefreshing } = useOutletContext<LayoutContext>()
  const location = useLocation()
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const latest = useLatest()
  const [loadError, setLoadError] = useState<string | null>(null)
  const [message, setMessage] = useState<Message | null>(null)
  const [formMessage, setFormMessage] = useState<Message | null>(null)
  const [rejecting, setRejecting] = useState<{ id: string; reason: string } | null>(null)
  const [defaultZone, setDefaultZone] = useState(DEFAULT_TIMEZONE)
  const [tasks, setTasks] = useState<any[]>([])
  const [executions, setExecutions] = useState<any[]>([])
  const [notifications, setNotifications] = useState<{ items: any[]; unread: number }>({ items: [], unread: 0 })
  const [accounts, setAccounts] = useState<any[]>([])
  const [pages, setPages] = useState<any[]>([])
  const [folders, setFolders] = useState<any[]>([])
  const [media, setMedia] = useState<any[]>([])
  const [state, setState] = useState<any>({})
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [taskFilter, setTaskFilter] = useState({ q: '', status: 'all', contentType: 'all' })
  const [historyFilter, setHistoryFilter] = useState({ taskId: 'all', status: 'all', from: '', to: '', q: '' })

  async function load(quiet = false) {
    const isLatest = latest()
    if (!quiet) { setLoading(true); setRefreshing(true) }
    try {
      const [taskRows, executionRows, notificationRows, accountRows, pageRows, folderRows, mediaRows, automationState, settings] = await Promise.all([
        api.automationTasks(),
        api.automationExecutions(),
        api.automationNotifications(),
        api.accounts(),
        api.pages(),
        api.folders(),
        api.mediaFiles(),
        api.automationState(),
        api.settings().catch(() => ({} as Record<string, string>))
      ])
      if (!isLatest()) return
      setTasks(taskRows)
      setExecutions(executionRows)
      setNotifications(notificationRows)
      setAccounts(accountRows)
      setPages(pageRows)
      setFolders(folderRows)
      setMedia(mediaRows)
      setState(automationState)
      const zone = settings.timezone || DEFAULT_TIMEZONE
      setDefaultZone(zone)
      setForm((f) => f.accountId || !accountRows.length ? f : { ...f, timezone: zone, accountId: (accountRows.find((a) => a.connectionStatus === 'connected') || accountRows[0]).id })
      setLoadError(null)
      window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED))
    } catch (e: any) {
      if (isLatest()) setLoadError(e?.message || 'Failed to load automation data.')
    } finally {
      if (isLatest()) { setLoading(false); setRefreshing(false) }
    }
  }

  useEffect(() => { void load() }, [refreshKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // Approvals and results arrive on their own while the page is open.
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden && !busy) void load(true) }, 10_000)
    return () => clearInterval(timer)
  }, [busy]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if ((location.state as any)?.notifications) {
      setTimeout(() => document.getElementById('notifications')?.scrollIntoView({ behavior: 'smooth' }), 400)
    }
  }, [location.state])

  const accountPages = useMemo(() => pages.filter((p) => p.accountId === form.accountId), [pages, form.accountId])
  const visibleMedia = useMemo(() => media.filter((m) => form.contentType === 'reel'
    ? m.mediaType === 'video'
    : form.contentType === 'picture' ? m.mediaType === 'image' : ['image', 'video'].includes(m.mediaType)), [media, form.contentType])
  const folderMedia = useMemo(() => media.filter((m) => m.folderId === form.mediaFolderId), [media, form.mediaFolderId])
  const filteredTasks = useMemo(() => tasks.filter((t) => {
    if (taskFilter.status !== 'all' && t.status !== taskFilter.status) return false
    if (taskFilter.contentType !== 'all' && t.contentType !== taskFilter.contentType) return false
    if (taskFilter.q) {
      const q = taskFilter.q.toLowerCase()
      return `${t.name || ''} ${t.description || ''} ${t.lastError || ''}`.toLowerCase().includes(q)
    }
    return true
  }), [tasks, taskFilter])
  const filteredExecutions = useMemo(() => executions.filter((e) => {
    if (historyFilter.taskId !== 'all' && e.taskId !== historyFilter.taskId) return false
    if (historyFilter.status !== 'all' && e.status !== historyFilter.status) return false
    if (historyFilter.q && !`${e.error || ''} ${e.task?.name || ''} ${e.publishJob?.caption || ''} ${pageNames(e.publishJob?.items)}`.toLowerCase().includes(historyFilter.q.toLowerCase())) return false
    const when = new Date(e.scheduledFor)
    if (historyFilter.from && when < new Date(`${historyFilter.from}T00:00:00`)) return false
    if (historyFilter.to && when > new Date(`${historyFilter.to}T23:59:59`)) return false
    return true
  }), [executions, historyFilter])

  const counts = useMemo(() => ({
    active: tasks.filter((t) => t.status === 'active').length,
    paused: tasks.filter((t) => t.status === 'paused').length,
    approval: tasks.filter((t) => t.status === 'pending_approval').length,
    failed: tasks.filter((t) => t.status === 'failed').length,
    completed: tasks.filter((t) => t.status === 'completed').length
  }), [tasks])

  function resetForm() {
    setEditingId(null)
    setForm((f) => ({ ...EMPTY_FORM, timezone: defaultZone, accountId: f.accountId || accounts[0]?.id || '' }))
  }

  function startEdit(task: any) {
    const timezone = task.timezone || defaultZone
    setEditingId(task.id)
    setFormMessage(null)
    setForm({
      name: task.name || '',
      description: task.description || '',
      accountId: task.accountId || '',
      pageIds: (task.pages || []).map((p: any) => p.pageId),
      contentType: task.contentType || 'picture',
      mediaSelection: task.mediaSelection || 'manual',
      mediaFolderId: task.mediaFolderId || '',
      mediaIds: parseMediaIds(task.mediaIds),
      caption: task.caption || '',
      hashtags: task.hashtags || '',
      scheduleType: task.scheduleType || 'one_time',
      recurrence: task.recurrence || 'daily',
      intervalMinutes: String(task.intervalMinutes || 60),
      timezone,
      scheduledAt: toZonedInput(task.scheduledAt, timezone),
      startAt: toZonedInput(task.startAt, timezone),
      endAt: toZonedInput(task.endAt, timezone),
      maxExecutions: task.maxExecutions ? String(task.maxExecutions) : '',
      retryCount: String(task.retryCount || 0),
      retryDelayMinutes: String(task.retryDelayMinutes || 5),
      requiresApproval: Boolean(task.requiresApproval),
      enabled: Boolean(task.enabled)
    })
    document.getElementById('task-builder')?.scrollIntoView({ block: 'start' })
  }

  function togglePage(id: string) {
    setForm((f) => ({ ...f, pageIds: f.pageIds.includes(id) ? f.pageIds.filter((p) => p !== id) : [...f.pageIds, id] }))
  }

  function toggleMedia(id: string) {
    setForm((f) => ({ ...f, mediaIds: f.mediaIds.includes(id) ? f.mediaIds.filter((m) => m !== id) : [...f.mediaIds, id] }))
  }

  async function submit() {
    setBusy('save')
    setFormMessage(null)
    try {
      const payload = {
        ...form,
        intervalMinutes: form.intervalMinutes ? Number(form.intervalMinutes) : null,
        maxExecutions: form.maxExecutions ? Number(form.maxExecutions) : null,
        retryCount: Number(form.retryCount),
        retryDelayMinutes: Number(form.retryDelayMinutes),
        scheduledAt: form.scheduleType === 'one_time' ? form.scheduledAt : null,
        startAt: form.scheduleType === 'recurring' ? form.startAt : null,
        endAt: form.endAt || null,
        mediaFolderId: form.mediaSelection === 'folder' ? form.mediaFolderId : null,
        mediaIds: form.mediaSelection === 'manual' ? form.mediaIds : []
      }
      if (editingId) await api.updateAutomationTask(editingId, payload)
      else await api.createAutomationTask(payload)
      setFormMessage({ tone: 'success', text: editingId ? 'Automation task updated.' : 'Automation task created.' })
      resetForm()
      await load()
    } catch (e: any) {
      setFormMessage({ tone: 'danger', text: e?.message || 'Failed to save automation task.' })
    } finally {
      setBusy(null)
    }
  }

  async function perform(key: string, run: () => Promise<Message | null>) {
    setBusy(key)
    setMessage(null)
    let next: Message | null
    try {
      next = await run()
    } catch (e: any) {
      next = { tone: 'danger', text: e?.message || 'That did not work.' }
    }
    // Reload first, so the message is not lost behind it.
    await load(true)
    setMessage(next)
    setBusy(null)
  }

  function runAction(task: any, action: TaskAction) {
    if (action === 'stop' && !window.confirm(`Stop "${task.name}"? Runs that are waiting are cancelled. You can start the task again later.`)) return
    void perform(`${action}:${task.id}`, async () => {
      await api.automationTaskAction(task.id, action)
      return { tone: 'success', text: ACTIONS[action].done }
    })
  }

  function deleteTask(task: any) {
    if (!window.confirm(`Delete "${task.name}" and its run history? Posts already on Facebook stay there.`)) return
    void perform(`delete:${task.id}`, async () => {
      await api.deleteAutomationTask(task.id)
      if (editingId === task.id) resetForm()
      return { tone: 'success', text: 'Automation task deleted.' }
    })
  }

  function approve(task: any, execution: any) {
    void perform(`approve:${execution.id}`, async () => {
      await api.approveAutomationExecution(task.id, execution.id)
      return { tone: 'success', text: 'Run approved. The scheduler will publish it within a few seconds.' }
    })
  }

  function reject(task: any, execution: any, reason: string) {
    void perform(`reject:${execution.id}`, async () => {
      await api.rejectAutomationExecution(task.id, execution.id, reason)
      setRejecting(null)
      return { tone: 'success', text: 'Run rejected. Nothing was published.' }
    })
  }

  async function markRead(id: string) {
    try { await api.markAutomationNotificationRead(id); await load(true) } catch (e: any) { setMessage({ tone: 'danger', text: e?.message || 'Failed to mark notification read.' }) }
  }

  async function markAllRead() {
    try { await api.markAllAutomationNotificationsRead(); await load(true) } catch (e: any) { setMessage({ tone: 'danger', text: e?.message || 'Failed to mark notifications read.' }) }
  }

  function runDue() {
    void perform('run', async () => {
      const result = await api.runAutomationNow()
      return { tone: 'success', text: `Checked for due tasks. ${result.prepared || 0} prepared.` }
    })
  }

  const waiting = tasks.flatMap((t) => (t.executions || []).filter((x: any) => x.status === 'pending_approval').map((x: any) => ({ task: t, run: x })))
  const dirty = Boolean(editingId || form.name || form.caption || form.mediaIds.length || form.pageIds.length)

  function renderApproval(task: any, run: any) {
    const job = run.publishJob
    return (
      <div className="mt-3 space-y-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-4" data-testid="automation-approval">
        <p className="text-sm font-medium">Approval requested. Nothing has been published yet.</p>
        {job ? (
          <div className="flex flex-wrap gap-4">
            <div className="flex gap-2">
              {(job.media || []).slice(0, 4).map(({ media: m }: any) => m && (
                m.mediaType === 'image'
                  ? <img key={m.id} src={api.mediaFileContentUrl(m.id)} alt={m.filename} title={m.filename} className="h-24 w-24 rounded-md border bg-muted object-cover" />
                  : <div key={m.id} title={m.filename} className="flex h-24 w-24 flex-col items-center justify-center gap-1 rounded-md border bg-muted p-1 text-muted-foreground"><FileVideo2 className="h-6 w-6" /><span className="w-full truncate text-center text-[11px]">{m.filename}</span></div>
              ))}
              {(job.media || []).length > 4 && <span className="self-center text-xs text-muted-foreground">+{job.media.length - 4} more</span>}
            </div>
            <dl className="grid min-w-[240px] flex-1 grid-cols-[auto_1fr] content-start gap-x-3 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Pages</dt><dd>{pageNames(job.items)}</dd>
              <dt className="text-muted-foreground">Caption</dt><dd className="whitespace-pre-wrap">{job.caption || 'No caption'}</dd>
              {job.hashtags && <><dt className="text-muted-foreground">Hashtags</dt><dd>{job.hashtags}</dd></>}
              <dt className="text-muted-foreground">Due</dt><dd>{formatDateTime(run.scheduledFor)}</dd>
            </dl>
          </div>
        ) : <p className="text-sm text-muted-foreground">The content for this run could not be loaded.</p>}
        {task.status === 'paused' && <p className="text-xs text-warning-text">Resume this task before you approve its run.</p>}
        {rejecting?.id === run.id ? (
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (rejecting?.reason.trim()) reject(task, run, rejecting.reason.trim()) }}>
            <label className="min-w-[240px] flex-1 text-sm"><span className="text-muted-foreground">Why are you rejecting it?</span>
              <Input autoFocus className="mt-1" data-testid="automation-reject-reason" value={rejecting?.reason || ''} onChange={(e) => setRejecting({ id: run.id, reason: e.target.value })} />
            </label>
            <Button type="submit" variant="destructive" disabled={!!busy || !rejecting?.reason.trim()} data-testid="automation-reject-confirm">Reject run</Button>
            <Button type="button" variant="ghost" onClick={() => setRejecting(null)}>Keep it</Button>
          </form>
        ) : (
          <div className="flex gap-2">
            <Button size="sm" variant="success" onClick={() => approve(task, run)} disabled={!!busy || !job || task.status === 'paused'} data-testid="automation-approve"><CheckCircle2 className="h-3.5 w-3.5" />Approve and publish</Button>
            <Button size="sm" variant="outline" onClick={() => setRejecting({ id: run.id, reason: '' })} disabled={!!busy} data-testid="automation-reject"><XCircle className="h-3.5 w-3.5" />Reject</Button>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-6" data-testid="automation-page">
      <PageHeader title="Automation Dashboard" subtitle="Build safe publishing tasks, review approvals, and inspect every execution.">
        <Button variant="outline" onClick={() => void load()} disabled={loading} data-testid="automation-refresh">
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Refresh
        </Button>
        <Button variant="secondary" onClick={runDue} disabled={!!busy} data-testid="automation-run-due">
          <Bot className="h-4 w-4" />{busy === 'run' ? 'Running...' : 'Run due tasks'}
        </Button>
      </PageHeader>

      {loadError && <Notice tone="danger" data-testid="automation-error">{loadError}</Notice>}
      {message && <Notice tone={message.tone} data-testid="automation-notice" onDismiss={() => setMessage(null)}>{message.text}</Notice>}

      <Card>
        <CardContent className="grid grid-cols-2 gap-y-4 p-0 sm:grid-cols-5 sm:divide-x">
          {[
            { label: 'Active', value: counts.active },
            { label: 'Paused', value: counts.paused },
            { label: 'Awaiting approval', value: counts.approval, alert: 'text-warning-text' },
            { label: 'Failed', value: counts.failed, alert: 'text-danger-text' },
            { label: 'Completed', value: counts.completed }
          ].map((s) => (
            <div key={s.label} className="px-5 py-4" data-testid={`automation-stat-${s.label.toLowerCase().replace(/\s+/g, '-')}`}>
              <div className={`text-2xl font-semibold tabular-nums ${s.value && s.alert ? s.alert : ''}`}>{formatNumber(s.value)}</div>
              <div className="text-xs text-muted-foreground">{s.label}</div>
            </div>
          ))}
        </CardContent>
      </Card>

      {waiting.length > 0 && (
        <Notice tone="warning">
          {waiting.length === 1 ? `"${waiting[0].task.name}" is` : `${waiting.length} runs are`} waiting for your approval.{' '}
          <button type="button" className="font-medium text-info-text hover:underline" onClick={() => document.getElementById(`task-${waiting[0].task.id}`)?.scrollIntoView({ block: 'center' })}>Review now</button>
        </Notice>
      )}

      <Card id="task-builder" className="scroll-mt-4">
        <CardHeader>
          <CardTitle>{editingId ? 'Edit automation task' : 'Task Builder'}</CardTitle>
          <CardDescription>Define exactly what should publish, when, and whether a person must approve it first.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            <label className="text-sm"><span className="text-muted-foreground">Task name</span><Input data-testid="automation-task-name" className="mt-1" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Weekly recap" /></label>
            <label className="text-sm"><span className="text-muted-foreground">Connected account</span>
              <Select className="mt-1" data-testid="automation-account" value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value, pageIds: [] })}>
                <option value="">Select account</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.accountName}</option>)}
              </Select>
            </label>
            <label className="text-sm"><span className="text-muted-foreground">Publishing type</span>
              <Select className="mt-1" data-testid="automation-content-type" value={form.contentType} onChange={(e) => setForm({ ...form, contentType: e.target.value, mediaIds: [] })}>
                <option value="picture">Picture post</option>
                <option value="reel">Reel</option>
                <option value="story">Story (manual workflow only)</option>
              </Select>
            </label>
          </div>

          <div>
            <div className="mb-2 text-sm text-muted-foreground">Authorized Pages</div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="automation-pages">
              {accountPages.map((p) => (
                <label key={p.id} className="flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm hover:bg-accent/40">
                  <input type="checkbox" data-testid={`automation-page-${p.id}`} checked={form.pageIds.includes(p.id)} onChange={() => togglePage(p.id)} />
                  <span className="truncate">{p.pageName}</span>
                </label>
              ))}
              {!accountPages.length && <p className="text-sm text-muted-foreground">Select a connected account with Pages.</p>}
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <div className="mb-2 text-sm text-muted-foreground">Media source</div>
              <div className="flex gap-4 text-sm">
                <label className="flex items-center gap-2"><input type="radio" data-testid="automation-media-manual" checked={form.mediaSelection === 'manual'} onChange={() => setForm({ ...form, mediaSelection: 'manual' })} /> Manual selection</label>
                <label className="flex items-center gap-2"><input type="radio" data-testid="automation-media-folder" checked={form.mediaSelection === 'folder'} onChange={() => setForm({ ...form, mediaSelection: 'folder' })} /> Media folder</label>
              </div>
              {form.mediaSelection === 'folder' ? (
                <Select className="mt-2" data-testid="automation-media-folder" value={form.mediaFolderId} onChange={(e) => setForm({ ...form, mediaFolderId: e.target.value })}>
                  <option value="">Select folder</option>
                  {folders.map((f) => <option key={f.id} value={f.id}>{f.folderName}</option>)}
                </Select>
              ) : (
                <div className="mt-2 grid max-h-44 gap-2 overflow-auto rounded-md border p-2 sm:grid-cols-2" data-testid="automation-media-list">
                  {visibleMedia.map((m) => (
                    <label key={m.id} className="flex items-center gap-2 rounded px-2 py-1 text-xs">
                      <input type="checkbox" data-testid={`automation-media-${m.id}`} checked={form.mediaIds.includes(m.id)} onChange={() => toggleMedia(m.id)} />
                      <span className="truncate">{m.filename}</span>
                    </label>
                  ))}
                  {!visibleMedia.length && <span className="text-xs text-muted-foreground">No compatible media available.</span>}
                </div>
              )}
              {form.mediaSelection === 'folder' && <p className="mt-1 text-xs text-muted-foreground">{folderMedia.length} eligible file(s) in this folder.</p>}
            </div>
            <div className="space-y-3">
              <label className="block text-sm"><span className="text-muted-foreground">Caption</span><Textarea className="mt-1 min-h-[76px]" data-testid="automation-caption" value={form.caption} onChange={(e) => setForm({ ...form, caption: e.target.value })} /></label>
              <label className="block text-sm"><span className="text-muted-foreground">Hashtags</span><Input data-testid="automation-hashtags" className="mt-1" value={form.hashtags} onChange={(e) => setForm({ ...form, hashtags: e.target.value })} placeholder="#superreel" /></label>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <label className="text-sm"><span className="text-muted-foreground">Schedule</span>
              <Select className="mt-1" data-testid="automation-schedule-type" value={form.scheduleType} onChange={(e) => setForm({ ...form, scheduleType: e.target.value as any })}>
                <option value="one_time">One time</option>
                <option value="recurring">Recurring</option>
              </Select>
            </label>
            {form.scheduleType === 'one_time' ? (
              <label className="text-sm"><span className="text-muted-foreground">Run at</span><Input data-testid="automation-scheduled-at" className="mt-1" type="datetime-local" value={form.scheduledAt} onChange={(e) => setForm({ ...form, scheduledAt: e.target.value })} /></label>
            ) : (
              <>
                <label className="text-sm"><span className="text-muted-foreground">Start at</span><Input data-testid="automation-start-at" className="mt-1" type="datetime-local" value={form.startAt} onChange={(e) => setForm({ ...form, startAt: e.target.value })} /></label>
                <label className="text-sm"><span className="text-muted-foreground">Recurrence</span>
                  <Select className="mt-1" data-testid="automation-recurrence" value={form.recurrence} onChange={(e) => setForm({ ...form, recurrence: e.target.value })}>
                    <option value="daily">Daily</option><option value="weekly">Weekly</option><option value="custom">Custom interval</option>
                  </Select>
                </label>
                {form.recurrence === 'custom' && <label className="text-sm"><span className="text-muted-foreground">Every (minutes)</span><Input data-testid="automation-interval" className="mt-1" type="number" min={1} value={form.intervalMinutes} onChange={(e) => setForm({ ...form, intervalMinutes: e.target.value })} /></label>}
              </>
            )}
            <label className="text-sm"><span className="text-muted-foreground">Timezone</span>
              <Select data-testid="automation-timezone" className="mt-1" value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })}>
                {timezoneOptions(form.timezone).map((tz) => <option key={tz} value={tz}>{tz}</option>)}
              </Select>
            </label>
            <label className="text-sm"><span className="text-muted-foreground">End at (optional)</span><Input data-testid="automation-end-at" className="mt-1" type="datetime-local" value={form.endAt} onChange={(e) => setForm({ ...form, endAt: e.target.value })} /></label>
            <label className="text-sm"><span className="text-muted-foreground">Max runs (optional)</span><Input data-testid="automation-max-executions" className="mt-1" type="number" min={1} value={form.maxExecutions} onChange={(e) => setForm({ ...form, maxExecutions: e.target.value })} /></label>
            <label className="text-sm"><span className="text-muted-foreground">Retries</span><Input data-testid="automation-retry-count" className="mt-1" type="number" min={0} max={10} value={form.retryCount} onChange={(e) => setForm({ ...form, retryCount: e.target.value })} /></label>
            <label className="text-sm"><span className="text-muted-foreground">Retry delay (minutes)</span><Input data-testid="automation-retry-delay" className="mt-1" type="number" min={1} value={form.retryDelayMinutes} onChange={(e) => setForm({ ...form, retryDelayMinutes: e.target.value })} /></label>
          </div>

          <ZonedTimeHint value={form.scheduleType === 'one_time' ? form.scheduledAt : form.startAt} timezone={form.timezone} verb={form.scheduleType === 'one_time' ? 'Runs' : 'First run'} />

          <div className="flex flex-wrap items-center gap-5 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" data-testid="automation-requires-approval" checked={form.requiresApproval} onChange={(e) => setForm({ ...form, requiresApproval: e.target.checked })} /> Require approval before publishing</label>
            <label className="flex items-center gap-2"><input type="checkbox" data-testid="automation-enabled" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /> Enabled</label>
          </div>
          {form.contentType === 'story' && <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-warning-text">Official Page Story publishing is unsupported. Story tasks will always require a manual browser workflow and will never report a fake publish.</p>}

          <div className="flex flex-wrap gap-2">
            <Button data-testid="automation-save" onClick={() => void submit()} disabled={busy === 'save'}>{busy === 'save' ? 'Saving...' : editingId ? 'Save changes' : 'Create task'}</Button>
            {dirty && <Button variant="ghost" onClick={() => { resetForm(); setFormMessage(null) }}>{editingId ? 'Cancel edit' : 'Clear form'}</Button>}
          </div>
          {formMessage && <Notice tone={formMessage.tone} data-testid="automation-form-message" onDismiss={() => setFormMessage(null)}>{formMessage.text}</Notice>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Tasks</CardTitle>
          <CardDescription>Start, pause, resume, stop, approve, and monitor automation tasks.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Input data-testid="automation-task-search" className="max-w-xs" placeholder="Search tasks" value={taskFilter.q} onChange={(e) => setTaskFilter({ ...taskFilter, q: e.target.value })} />
            <Select className="w-auto" data-testid="automation-task-status-filter" value={taskFilter.status} onChange={(e) => setTaskFilter({ ...taskFilter, status: e.target.value })}>
              <option value="all">All statuses</option>
              {['active', 'paused', 'pending_approval', 'completed', 'failed', 'stopped'].map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
            </Select>
            <Select className="w-auto" data-testid="automation-task-type-filter" value={taskFilter.contentType} onChange={(e) => setTaskFilter({ ...taskFilter, contentType: e.target.value })}>
              <option value="all">All types</option><option value="picture">Picture</option><option value="reel">Reel</option><option value="story">Story</option>
            </Select>
          </div>
          {filteredTasks.length === 0 ? (tasks.length ? <EmptyState title="No matching tasks" description="Change the search or filters to see more." /> : <EmptyState title="No automation tasks" description="Create a task above to get started." />) : (
            <div className="space-y-3">
              {filteredTasks.map((t) => {
                const pending = (t.executions || []).find((x: any) => x.status === 'pending_approval')
                const last = (t.executions || []).find((x: any) => ['published', 'failed'].includes(x.status))
                const openRun = (t.executions || []).some((x: any) => OPEN_RUN.includes(x.status))
                const runs = t.executedCount || 0
                return (
                  <div key={t.id} id={`task-${t.id}`} className="rounded-lg border p-4" data-testid="automation-task">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{t.name}</span>
                          <Badge tone={statusTone(t.status)}>{statusLabel(t.status)}</Badge>
                          <Badge tone="muted">{t.contentType}</Badge>
                          {t.requiresApproval && <Badge tone="muted">needs approval</Badge>}
                        </div>
                        <div className="mt-1 text-xs text-muted-foreground">
                          {[
                            t.account?.accountName || 'No account',
                            pageNames(t.pages),
                            t.nextRunAt && ['active', 'paused'].includes(t.status) ? `next run ${formatDateTime(t.nextRunAt)}` : null,
                            `${runs} successful run${runs === 1 ? '' : 's'}`,
                            last && outcome(last) ? `last run: ${outcome(last)}` : null
                          ].filter(Boolean).join(' · ')}
                        </div>
                        {t.lastError && <div className={`mt-1 text-xs ${t.status === 'failed' ? 'text-danger-text' : 'text-muted-foreground'}`}>{t.lastError}</div>}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" onClick={() => startEdit(t)} disabled={!!busy || openRun} title={pending ? 'Approve or reject the waiting run before you edit' : openRun ? 'Wait for the current run to finish, or pause the task' : undefined} data-testid="automation-edit-task">Edit</Button>
                        {actionsFor(t).map((action) => {
                          const { label, icon: Icon } = ACTIONS[action]
                          return <Button key={action} size="sm" variant="outline" onClick={() => runAction(t, action)} disabled={!!busy} data-testid={`automation-${action}-task`}><Icon className="h-3.5 w-3.5" />{label}</Button>
                        })}
                        <Button size="sm" variant="ghost" onClick={() => deleteTask(t)} disabled={!!busy} data-testid="automation-delete-task"><Trash2 className="h-3.5 w-3.5" />Delete</Button>
                      </div>
                    </div>
                    {pending && renderApproval(t, pending)}
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Execution history</CardTitle><CardDescription>Only genuine publishing results are shown as published.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Select className="w-auto" data-testid="automation-history-task" value={historyFilter.taskId} onChange={(e) => setHistoryFilter({ ...historyFilter, taskId: e.target.value })}>
              <option value="all">All tasks</option>
              {tasks.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select>
            <Select className="w-auto" data-testid="automation-history-status" value={historyFilter.status} onChange={(e) => setHistoryFilter({ ...historyFilter, status: e.target.value })}>
              <option value="all">All statuses</option>
              {['published', 'failed', 'pending_approval', 'approved', 'running', 'rejected', 'cancelled', 'requires_manual_action'].map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
            </Select>
            <Input type="date" aria-label="From date" className="w-auto" data-testid="automation-history-from" value={historyFilter.from} onChange={(e) => setHistoryFilter({ ...historyFilter, from: e.target.value })} />
            <Input type="date" aria-label="To date" className="w-auto" data-testid="automation-history-to" value={historyFilter.to} onChange={(e) => setHistoryFilter({ ...historyFilter, to: e.target.value })} />
            <Input data-testid="automation-history-search" className="max-w-xs" placeholder="Search executions" value={historyFilter.q} onChange={(e) => setHistoryFilter({ ...historyFilter, q: e.target.value })} />
          </div>
          {filteredExecutions.length === 0 ? <EmptyState title="No executions" description={executions.length ? 'No runs match these filters.' : 'Task runs and genuine publish results will appear here.'} /> : (
            <div className="divide-y">
              {filteredExecutions.map((x) => (
                <div key={x.id} className="space-y-2 py-3 text-sm first:pt-0 last:pb-0" data-testid="automation-execution">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{x.task?.name || 'Task'}</span>
                    <Badge tone={statusTone(x.status)}>{statusLabel(x.status)}</Badge>
                    {outcome(x) && <span className="text-xs">{outcome(x)}</span>}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {[formatDateTime(x.scheduledFor), x.contentType, `attempt ${x.attempt}`, x.approvalStatus && x.approvalStatus !== 'not_required' ? `approval: ${statusLabel(x.approvalStatus)}` : null].filter(Boolean).join(' · ')}
                  </div>
                  {x.publishJob?.items?.length > 0 && ['published', 'failed'].includes(x.status)
                    ? <PublishItems jobId={x.publishJob.id} items={x.publishJob.items} onChanged={() => void load(true)} onError={(text) => setMessage({ tone: 'danger', text })} />
                    : (x.error || x.rejectedReason) && <div className={`text-xs ${x.status === 'failed' ? 'text-danger-text' : 'text-muted-foreground'}`}>{x.error || x.rejectedReason}</div>}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card id="notifications" className="scroll-mt-4">
        <CardHeader>
          <div className="flex items-center justify-between">
            <div><CardTitle>Notifications</CardTitle><CardDescription>{notifications.unread ? `${notifications.unread} unread` : 'All read'}</CardDescription></div>
            <Button variant="outline" size="sm" onClick={() => void markAllRead()} disabled={!notifications.unread} data-testid="automation-mark-all-read">Mark all read</Button>
          </div>
        </CardHeader>
        <CardContent>
          {notifications.items.length === 0 ? <EmptyState title="No notifications" description="Automation events will appear here." /> : (
            <div className="max-h-[480px] divide-y overflow-auto">
              {notifications.items.map((n) => (
                <div key={n.id} className="flex flex-wrap items-center justify-between gap-2 py-3" data-testid="automation-notification">
                  <div className="flex items-start gap-3">
                    <Badge tone={notificationTone(n.type)}>{statusLabel(n.type)}</Badge>
                    <div><div className="text-sm font-medium">{n.title}</div><div className="text-xs text-muted-foreground">{n.message}</div><div className="text-[11px] text-muted-foreground">{formatDateTime(n.createdAt)}</div></div>
                  </div>
                  {n.status === 'unread' && <Button size="sm" variant="ghost" onClick={() => void markRead(n.id)} data-testid="automation-mark-read">Mark read</Button>}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground" data-testid="automation-engine-state">
        Automation engine: {state.ticking ? 'running a tick' : 'idle'} · scheduler responsible for publishing.
      </p>
    </div>
  )
}
