import { useEffect, useMemo, useState } from 'react'
import { useLocation, useOutletContext } from 'react-router-dom'
import { Bot, CheckCircle2, Clock3, Pause, Play, RefreshCw, RotateCcw, Square, Trash2, XCircle } from 'lucide-react'
import { api } from '@/lib/api'
import type { LayoutContext } from '@/components/layout/AppLayout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { EmptyState } from '@/components/EmptyState'
import { Input } from '@/components/ui/input'
import { formatDateTime, statusTone } from '@/lib/utils'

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

function toLocalInput(value?: string | Date | null) {
  if (!value) return ''
  const d = typeof value === 'string' ? new Date(value) : value
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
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
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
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

  async function load() {
    setLoading(true)
    setRefreshing(true)
    try {
      const [taskRows, executionRows, notificationRows, accountRows, pageRows, folderRows, mediaRows, automationState] = await Promise.all([
        api.automationTasks(),
        api.automationExecutions(),
        api.automationNotifications(),
        api.accounts(),
        api.pages(),
        api.folders(),
        api.mediaFiles(),
        api.automationState()
      ])
      setTasks(taskRows)
      setExecutions(executionRows)
      setNotifications(notificationRows)
      setAccounts(accountRows)
      setPages(pageRows)
      setFolders(folderRows)
      setMedia(mediaRows)
      setState(automationState)
      if (!form.accountId && accountRows.length) setForm((f) => ({ ...f, accountId: accountRows[0].id }))
      setError(null)
    } catch (e: any) {
      setError(e?.message || 'Failed to load automation data.')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  useEffect(() => { void load() }, [refreshKey])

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
    if (historyFilter.q && !`${e.error || ''} ${e.task?.name || ''}`.toLowerCase().includes(historyFilter.q.toLowerCase())) return false
    const when = new Date(e.scheduledFor)
    if (historyFilter.from && when < new Date(historyFilter.from)) return false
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
    setForm({ ...EMPTY_FORM, accountId: accounts[0]?.id || '' })
    setError(null)
  }

  function startEdit(task: any) {
    setEditingId(task.id)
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
      timezone: task.timezone || 'Asia/Phnom_Penh',
      scheduledAt: toLocalInput(task.scheduledAt),
      startAt: toLocalInput(task.startAt),
      endAt: toLocalInput(task.endAt),
      maxExecutions: task.maxExecutions ? String(task.maxExecutions) : '',
      retryCount: String(task.retryCount || 0),
      retryDelayMinutes: String(task.retryDelayMinutes || 5),
      requiresApproval: Boolean(task.requiresApproval),
      enabled: Boolean(task.enabled)
    })
    document.getElementById('main-scroll')?.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function togglePage(id: string) {
    setForm((f) => ({ ...f, pageIds: f.pageIds.includes(id) ? f.pageIds.filter((p) => p !== id) : [...f.pageIds, id] }))
  }

  function toggleMedia(id: string) {
    setForm((f) => ({ ...f, mediaIds: f.mediaIds.includes(id) ? f.mediaIds.filter((m) => m !== id) : [...f.mediaIds, id] }))
  }

  async function submit() {
    setBusy('save')
    setError(null)
    setNotice(null)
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
      setNotice(editingId ? 'Automation task updated.' : 'Automation task created.')
      resetForm()
      await load()
    } catch (e: any) {
      setError(e?.message || 'Failed to save automation task.')
    } finally {
      setBusy(null)
    }
  }

  async function runAction(id: string, action: 'start' | 'pause' | 'resume' | 'stop') {
    setBusy(`${action}:${id}`)
    setError(null)
    setNotice(null)
    try {
      await api.automationTaskAction(id, action)
      setNotice(`Task ${action}ed.`)
      await load()
    } catch (e: any) {
      setError(e?.message || `Failed to ${action} task.`)
    } finally {
      setBusy(null)
    }
  }

  async function deleteTask(id: string) {
    if (!window.confirm('Delete this automation task? Its execution history will be removed.')) return
    setBusy(`delete:${id}`)
    try {
      await api.deleteAutomationTask(id)
      setNotice('Automation task deleted.')
      if (editingId === id) resetForm()
      await load()
    } catch (e: any) {
      setError(e?.message || 'Failed to delete task.')
    } finally {
      setBusy(null)
    }
  }

  async function decide(task: any, execution: any, approve: boolean) {
    setBusy(`${approve ? 'approve' : 'reject'}:${execution.id}`)
    setError(null)
    try {
      if (approve) await api.approveAutomationExecution(task.id, execution.id)
      else {
        const reason = window.prompt('Reason for rejecting this automation run?')
        if (!reason) return
        await api.rejectAutomationExecution(task.id, execution.id, reason)
      }
      setNotice(approve ? 'Run approved. The scheduler will publish it using the existing publishing flow.' : 'Run rejected.')
      await load()
    } catch (e: any) {
      setError(e?.message || 'Failed to update approval.')
    } finally {
      setBusy(null)
    }
  }

  async function markRead(id: string) {
    try { await api.markAutomationNotificationRead(id); await load() } catch (e: any) { setError(e?.message || 'Failed to mark notification read.') }
  }

  async function markAllRead() {
    try { await api.markAllAutomationNotificationsRead(); setNotice('All notifications marked as read.'); await load() } catch (e: any) { setError(e?.message || 'Failed to mark notifications read.') }
  }

  async function runDue() {
    setBusy('run')
    try {
      const result = await api.runAutomationNow()
      setNotice(`Automation tick complete: ${result.prepared || 0} task(s) prepared, ${result.automation?.recovered || 0} recovered.`)
      await load()
    } catch (e: any) {
      setError(e?.message || 'Automation tick failed.')
    } finally { setBusy(null) }
  }

  return (
    <div className="space-y-6" data-testid="automation-page">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="page-title">Automation Dashboard</h2>
          <p className="page-subtitle">Build safe publishing tasks, review approvals, and inspect every execution.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void load()} disabled={loading} data-testid="automation-refresh">
            <RefreshCw className={`h-4 w-4 mr-2 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </Button>
          <Button variant="secondary" onClick={() => void runDue()} disabled={busy === 'run'} data-testid="automation-run-due">
            <Bot className="h-4 w-4 mr-2" /> Run due tasks
          </Button>
        </div>
      </div>

      {error && <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400" data-testid="automation-error">{error}</div>}
      {notice && <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-400" data-testid="automation-notice">{notice}</div>}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {[
          { label: 'Active', value: counts.active, tone: 'success' as const },
          { label: 'Paused', value: counts.paused, tone: 'warning' as const },
          { label: 'Awaiting approval', value: counts.approval, tone: 'warning' as const },
          { label: 'Failed', value: counts.failed, tone: 'danger' as const },
          { label: 'Completed', value: counts.completed, tone: 'primary' as const }
        ].map((s) => (
          <Card key={s.label} data-testid={`automation-stat-${s.label.toLowerCase().replace(/\s+/g, '-')}`}>
            <CardContent className="p-4">
              <div className="text-2xl font-semibold">{s.value}</div>
              <div className="text-xs text-muted-foreground">{s.label}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{editingId ? 'Edit automation task' : 'Task Builder'}</CardTitle>
          <CardDescription>Define exactly what should publish, when, and whether a person must approve it first.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            <label className="text-sm"><span className="text-muted-foreground">Task name</span><Input data-testid="automation-task-name" className="mt-1" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Weekly recap" /></label>
            <label className="text-sm"><span className="text-muted-foreground">Connected account</span>
              <select className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" data-testid="automation-account" value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value, pageIds: [] })}>
                <option value="">Select account</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.accountName}</option>)}
              </select>
            </label>
            <label className="text-sm"><span className="text-muted-foreground">Publishing type</span>
              <select className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" data-testid="automation-content-type" value={form.contentType} onChange={(e) => setForm({ ...form, contentType: e.target.value, mediaIds: [] })}>
                <option value="picture">Picture post</option>
                <option value="reel">Reel</option>
                <option value="story">Story (manual workflow only)</option>
              </select>
            </label>
          </div>

          <div>
            <div className="mb-2 text-sm text-muted-foreground">Authorized Pages</div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="automation-pages">
              {accountPages.map((p) => (
                <label key={p.id} className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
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
                <select className="mt-2 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" data-testid="automation-media-folder" value={form.mediaFolderId} onChange={(e) => setForm({ ...form, mediaFolderId: e.target.value })}>
                  <option value="">Select folder</option>
                  {folders.map((f) => <option key={f.id} value={f.id}>{f.folderName}</option>)}
                </select>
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
              <label className="block text-sm"><span className="text-muted-foreground">Caption</span><textarea className="mt-1 min-h-[76px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm" data-testid="automation-caption" value={form.caption} onChange={(e) => setForm({ ...form, caption: e.target.value })} /></label>
              <label className="block text-sm"><span className="text-muted-foreground">Hashtags</span><Input data-testid="automation-hashtags" className="mt-1" value={form.hashtags} onChange={(e) => setForm({ ...form, hashtags: e.target.value })} placeholder="#superreel" /></label>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <label className="text-sm"><span className="text-muted-foreground">Schedule</span>
              <select className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" data-testid="automation-schedule-type" value={form.scheduleType} onChange={(e) => setForm({ ...form, scheduleType: e.target.value as any })}>
                <option value="one_time">One time</option>
                <option value="recurring">Recurring</option>
              </select>
            </label>
            {form.scheduleType === 'one_time' ? (
              <label className="text-sm"><span className="text-muted-foreground">Run at</span><Input data-testid="automation-scheduled-at" className="mt-1" type="datetime-local" value={form.scheduledAt} onChange={(e) => setForm({ ...form, scheduledAt: e.target.value })} /></label>
            ) : (
              <>
                <label className="text-sm"><span className="text-muted-foreground">Start at</span><Input data-testid="automation-start-at" className="mt-1" type="datetime-local" value={form.startAt} onChange={(e) => setForm({ ...form, startAt: e.target.value })} /></label>
                <label className="text-sm"><span className="text-muted-foreground">Recurrence</span>
                  <select className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" data-testid="automation-recurrence" value={form.recurrence} onChange={(e) => setForm({ ...form, recurrence: e.target.value })}>
                    <option value="daily">Daily</option><option value="weekly">Weekly</option><option value="custom">Custom interval</option>
                  </select>
                </label>
                {form.recurrence === 'custom' && <label className="text-sm"><span className="text-muted-foreground">Every (minutes)</span><Input data-testid="automation-interval" className="mt-1" type="number" min={1} value={form.intervalMinutes} onChange={(e) => setForm({ ...form, intervalMinutes: e.target.value })} /></label>}
              </>
            )}
            <label className="text-sm"><span className="text-muted-foreground">Timezone</span><Input data-testid="automation-timezone" className="mt-1" value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} /></label>
            <label className="text-sm"><span className="text-muted-foreground">End at (optional)</span><Input data-testid="automation-end-at" className="mt-1" type="datetime-local" value={form.endAt} onChange={(e) => setForm({ ...form, endAt: e.target.value })} /></label>
            <label className="text-sm"><span className="text-muted-foreground">Max runs (optional)</span><Input data-testid="automation-max-executions" className="mt-1" type="number" min={1} value={form.maxExecutions} onChange={(e) => setForm({ ...form, maxExecutions: e.target.value })} /></label>
            <label className="text-sm"><span className="text-muted-foreground">Retries</span><Input data-testid="automation-retry-count" className="mt-1" type="number" min={0} max={10} value={form.retryCount} onChange={(e) => setForm({ ...form, retryCount: e.target.value })} /></label>
            <label className="text-sm"><span className="text-muted-foreground">Retry delay (minutes)</span><Input data-testid="automation-retry-delay" className="mt-1" type="number" min={1} value={form.retryDelayMinutes} onChange={(e) => setForm({ ...form, retryDelayMinutes: e.target.value })} /></label>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" data-testid="automation-requires-approval" checked={form.requiresApproval} onChange={(e) => setForm({ ...form, requiresApproval: e.target.checked })} /> Require approval before publishing</label>
            <label className="flex items-center gap-2"><input type="checkbox" data-testid="automation-enabled" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /> Enabled</label>
          </div>
          {form.contentType === 'story' && <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-400">Official Page Story publishing is unsupported. Story tasks will always require a manual browser workflow and will never report a fake publish.</p>}

          <div className="flex gap-2">
            <Button data-testid="automation-save" onClick={() => void submit()} disabled={busy === 'save'}>{busy === 'save' ? 'Saving...' : editingId ? 'Save changes' : 'Create task'}</Button>
            {(editingId || form.name || form.pageIds.length) && <Button variant="outline" onClick={resetForm}>Cancel edit</Button>}
          </div>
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
            <select className="h-10 rounded-md border border-input bg-background px-3 text-sm" data-testid="automation-task-status-filter" value={taskFilter.status} onChange={(e) => setTaskFilter({ ...taskFilter, status: e.target.value })}>
              <option value="all">All statuses</option>
              {['active', 'paused', 'pending_approval', 'completed', 'failed', 'stopped'].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select className="h-10 rounded-md border border-input bg-background px-3 text-sm" data-testid="automation-task-type-filter" value={taskFilter.contentType} onChange={(e) => setTaskFilter({ ...taskFilter, contentType: e.target.value })}>
              <option value="all">All types</option><option value="picture">Picture</option><option value="reel">Reel</option><option value="story">Story</option>
            </select>
          </div>
          {filteredTasks.length === 0 ? <EmptyState title="No automation tasks" description="Create a task above to get started." /> : (
            <div className="space-y-3">
              {filteredTasks.map((t) => {
                const pending = (t.executions || []).find((x: any) => x.status === 'pending_approval')
                return (
                  <div key={t.id} className="rounded-lg border p-4" data-testid="automation-task">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{t.name}</span>
                          <Badge tone={statusTone(t.status)}>{t.status}</Badge>
                          <Badge tone="muted">{t.contentType}</Badge>
                          {t.requiresApproval && <Badge tone="warning">approval required</Badge>}
                        </div>
                        <div className="mt-1 text-xs text-muted-foreground">
                          {t.account?.accountName || 'No account'} · {t.pages?.length || 0} Page(s) · next {formatDateTime(t.nextRunAt)} · {t.executedCount || 0} run(s)
                        </div>
                        {t.lastError && <div className="mt-1 text-xs text-red-400">{t.lastError}</div>}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" onClick={() => startEdit(t)} data-testid="automation-edit-task">Edit</Button>
                        <Button size="sm" variant="outline" onClick={() => void runAction(t.id, 'start')} disabled={busy === `start:${t.id}`} data-testid="automation-start-task"><Play className="h-3.5 w-3.5 mr-1" />Start</Button>
                        <Button size="sm" variant="outline" onClick={() => void runAction(t.id, 'pause')} disabled={busy === `pause:${t.id}`} data-testid="automation-pause-task"><Pause className="h-3.5 w-3.5 mr-1" />Pause</Button>
                        <Button size="sm" variant="outline" onClick={() => void runAction(t.id, 'resume')} disabled={busy === `resume:${t.id}`} data-testid="automation-resume-task"><RotateCcw className="h-3.5 w-3.5 mr-1" />Resume</Button>
                        <Button size="sm" variant="outline" onClick={() => void runAction(t.id, 'stop')} disabled={busy === `stop:${t.id}`} data-testid="automation-stop-task"><Square className="h-3.5 w-3.5 mr-1" />Stop</Button>
                        <Button size="sm" variant="destructive" onClick={() => void deleteTask(t.id)} disabled={busy === `delete:${t.id}`} data-testid="automation-delete-task"><Trash2 className="h-3.5 w-3.5 mr-1" />Delete</Button>
                      </div>
                    </div>
                    {pending && (
                      <div className="mt-3 rounded-md border border-amber-500/30 bg-amber-500/10 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-sm"><Clock3 className="mr-2 inline h-4 w-4" />Approval requested for run {pending.attempt}. No publish has happened yet.</div>
                          <div className="flex gap-2">
                            <Button size="sm" variant="success" onClick={() => void decide(t, pending, true)} disabled={busy === `approve:${pending.id}`} data-testid="automation-approve"><CheckCircle2 className="h-3.5 w-3.5 mr-1" />Approve</Button>
                            <Button size="sm" variant="destructive" onClick={() => void decide(t, pending, false)} disabled={busy === `reject:${pending.id}`} data-testid="automation-reject"><XCircle className="h-3.5 w-3.5 mr-1" />Reject</Button>
                          </div>
                        </div>
                      </div>
                    )}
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
            <select className="h-10 rounded-md border border-input bg-background px-3 text-sm" data-testid="automation-history-task" value={historyFilter.taskId} onChange={(e) => setHistoryFilter({ ...historyFilter, taskId: e.target.value })}>
              <option value="all">All tasks</option>
              {tasks.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <select className="h-10 rounded-md border border-input bg-background px-3 text-sm" data-testid="automation-history-status" value={historyFilter.status} onChange={(e) => setHistoryFilter({ ...historyFilter, status: e.target.value })}>
              <option value="all">All statuses</option>
              {['published', 'failed', 'pending_approval', 'approved', 'running', 'rejected', 'cancelled', 'requires_manual_action'].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <Input type="date" data-testid="automation-history-from" value={historyFilter.from} onChange={(e) => setHistoryFilter({ ...historyFilter, from: e.target.value })} />
            <Input type="date" data-testid="automation-history-to" value={historyFilter.to} onChange={(e) => setHistoryFilter({ ...historyFilter, to: e.target.value })} />
            <Input data-testid="automation-history-search" className="max-w-xs" placeholder="Search executions" value={historyFilter.q} onChange={(e) => setHistoryFilter({ ...historyFilter, q: e.target.value })} />
          </div>
          {filteredExecutions.length === 0 ? <EmptyState title="No executions" description="Task runs and genuine publish results will appear here." /> : (
            <div className="space-y-2">
              {filteredExecutions.map((x) => (
                <div key={x.id} className="rounded-lg border px-4 py-3 text-sm" data-testid="automation-execution">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>{x.task?.name || 'Task'} · attempt {x.attempt}</span>
                    <Badge tone={statusTone(x.status)}>{x.status}</Badge>
                  </div>
                  <div className="text-xs text-muted-foreground">{formatDateTime(x.scheduledFor)} · {x.contentType || '-'} · {x.approvalStatus || 'not_required'}</div>
                  {x.error && <div className="text-xs text-red-400">{x.error}</div>}
                  {x.result && <details className="mt-1 text-xs"><summary className="cursor-pointer text-muted-foreground">Result</summary><pre className="mt-1 overflow-auto whitespace-pre-wrap">{x.result}</pre></details>}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card id="notifications">
        <CardHeader>
          <div className="flex items-center justify-between">
            <div><CardTitle>Notifications</CardTitle><CardDescription>{notifications.unread} unread event(s), deduplicated by task and run.</CardDescription></div>
            <Button variant="outline" size="sm" onClick={() => void markAllRead()} data-testid="automation-mark-all-read">Mark all read</Button>
          </div>
        </CardHeader>
        <CardContent>
          {notifications.items.length === 0 ? <EmptyState title="No notifications" description="Automation events will appear here." /> : (
            <div className="space-y-2">
              {notifications.items.map((n) => (
                <div key={n.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-3" data-testid="automation-notification">
                  <div className="flex items-start gap-3">
                    <Badge tone={notificationTone(n.type)}>{n.type}</Badge>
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
