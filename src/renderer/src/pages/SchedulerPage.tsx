import { useEffect, useMemo, useState } from 'react'
import { addDays, addMonths, addWeeks, endOfMonth, endOfWeek, format, isSameDay, isSameMonth, parseISO, startOfMonth, startOfWeek } from 'date-fns'
import { CalendarClock, ChevronLeft, ChevronRight, Clock3, Edit2, Plus, RefreshCw, XCircle } from 'lucide-react'
import { api } from '@/lib/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { formatDateTime, statusTone } from '@/lib/utils'

type ViewMode = 'day' | 'week' | 'month'
const TZ = 'Asia/Phnom_Penh'

function toLocalInput(iso?: string | null) {
  if (!iso) return ''
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  // interpret in local browser time for editing; value stored/normalized by backend timezone
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function typeColor(t: string) {
  if (t === 'reel') return 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30'
  if (t === 'picture') return 'bg-sky-500/15 text-sky-300 border-sky-500/30'
  return 'bg-amber-500/15 text-amber-300 border-amber-500/30'
}

export default function SchedulerPage() {
  const [jobs, setJobs] = useState<any[]>([])
  const [accounts, setAccounts] = useState<any[]>([])
  const [pages, setPages] = useState<any[]>([])
  const [media, setMedia] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [view, setView] = useState<ViewMode>('month')
  const [cursor, setCursor] = useState(new Date())
  const [filter, setFilter] = useState({ status: 'all', contentType: 'all', accountId: 'all', pageId: 'all', q: '' })
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState({ accountId: '', pageIds: [] as string[], contentType: 'reel' as 'reel'|'picture'|'story', mediaIds: [] as string[], caption: '', hashtags: '', scheduledAt: '', timezone: TZ })

  async function load() {
    setLoading(true); setError(null)
    try {
      const params: any = {}
      Object.entries(filter).forEach(([k, v]) => { if (v && v !== 'all') params[k] = v })
      const [j, a, p, m] = await Promise.all([api.schedule(params), api.accounts(), api.pages(), api.mediaFiles()])
      setJobs(j); setAccounts(a); setPages(p); setMedia(m)
      if (!form.accountId) {
        const preferred = a.find((x: any) => x.connectionStatus === 'connected')?.id || a[0]?.id || ''
        setForm((f) => ({ ...f, accountId: preferred }))
      }
    } catch (e: any) { setError(e.message || 'Failed to load scheduler') }
    finally { setLoading(false) }
  }
  useEffect(() => { load() }, []) // eslint-disable-line

  const accountPages = useMemo(() => pages.filter((p) => p.accountId === form.accountId), [pages, form.accountId])
  const visibleMedia = useMemo(() => media.filter((m) => form.contentType === 'reel' ? m.mediaType === 'video' : form.contentType === 'picture' ? m.mediaType === 'image' : true), [media, form.contentType])

  function resetForm() {
    setEditingId(null)
    setForm({ accountId: form.accountId || accounts[0]?.id || '', pageIds: [], contentType: 'reel', mediaIds: [], caption: '', hashtags: '', scheduledAt: '', timezone: TZ })
  }

  function startEdit(job: any) {
    setEditingId(job.id)
    setForm({
      accountId: job.accountId,
      pageIds: (job.items || []).map((i: any) => i.pageId),
      contentType: job.contentType,
      mediaIds: (job.media || []).map((m: any) => m.mediaId),
      caption: job.caption || '',
      hashtags: job.hashtags || '',
      scheduledAt: toLocalInput(job.scheduledAt),
      timezone: job.timezone || TZ
    })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function togglePage(id: string) { setForm((f) => ({ ...f, pageIds: f.pageIds.includes(id) ? f.pageIds.filter(x=>x!==id) : [...f.pageIds, id] })) }
  function toggleMedia(id: string) { setForm((f) => ({ ...f, mediaIds: f.contentType === 'picture' ? (f.mediaIds.includes(id) ? f.mediaIds.filter(x=>x!==id) : [...f.mediaIds, id].slice(0,10)) : (f.mediaIds.includes(id) ? [] : [id]) })) }

  async function submit(mode: 'draft' | 'schedule' = 'schedule') {
    setBusy('save'); setError(null); setNotice(null)
    try {
      // send naive datetime-local value + timezone; backend interprets in selected timezone
      const payload = { ...form, mode, scheduledAt: form.scheduledAt || null }
      if (editingId) await api.updateSchedule(editingId, payload)
      else await api.createSchedule(payload)
      setNotice(editingId ? 'Scheduled post updated.' : (mode === 'draft' ? 'Draft saved.' : 'Post scheduled.'))
      resetForm()
      await load()
    } catch (e: any) { setError(e.message || 'Failed to save schedule') }
    finally { setBusy(null) }
  }

  async function cancelJob(id: string) {
    if (!window.confirm('Cancel this scheduled post?')) return
    setBusy(`cancel:${id}`); setError(null)
    try { await api.cancelSchedule(id); setNotice('Scheduled post cancelled.'); await load() } catch (e:any) { setError(e.message) } finally { setBusy(null) }
  }

  async function runDue() {
    setBusy('run'); setError(null)
    try { const r = await api.runDueSchedule(); setNotice(`Scheduler tick complete. Processed: ${r.processed || 0}.`); await load() } catch(e:any){ setError(e.message) } finally { setBusy(null) }
  }

  const range = useMemo(() => {
    if (view === 'day') return { start: new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate()), end: new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate(), 23,59,59,999) }
    if (view === 'week') return { start: startOfWeek(cursor, { weekStartsOn: 1 }), end: endOfWeek(cursor, { weekStartsOn: 1 }) }
    return { start: startOfMonth(cursor), end: endOfMonth(cursor) }
  }, [view, cursor])

  const visibleJobs = useMemo(() => jobs.filter((j) => { const d = new Date(j.scheduledAt); return d >= range.start && d <= range.end }), [jobs, range])
  const days = useMemo(() => {
    if (view === 'day') return [range.start]
    const start = view === 'week' ? range.start : startOfWeek(range.start, { weekStartsOn: 1 })
    const end = view === 'week' ? range.end : endOfWeek(range.end, { weekStartsOn: 1 })
    const out: Date[] = []; for (let d = start; d <= end; d = addDays(d, 1)) out.push(d); return out
  }, [view, range])

  const upcoming = jobs.filter((j) => j.status === 'Scheduled' && new Date(j.scheduledAt) >= new Date()).slice(0, 8)
  const failed = jobs.filter((j) => j.status === 'Failed' && j.scheduledAt).slice(0, 8)

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div>
          <h2 className="page-title">Scheduler</h2>
          <p className="page-subtitle">Schedule Reels, picture posts, and Story workflows. Default timezone: <span className="font-medium text-foreground">{TZ}</span>.</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Button variant="outline" onClick={runDue} disabled={busy==='run'}><Clock3 className={`h-4 w-4 mr-2 ${busy==='run'?'animate-spin':''}`} />Run due now</Button>
          <Button variant="outline" onClick={load}><RefreshCw className={`h-4 w-4 mr-2 ${loading?'animate-spin':''}`} />Refresh</Button>
        </div>
      </div>
      {error && <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">{error}</div>}
      {notice && <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">{notice}</div>}

      <div className="grid gap-6 xl:grid-cols-[1.1fr_0.9fr]">
        <Card>
          <CardHeader>
            <CardTitle>{editingId ? 'Edit scheduled post' : 'Create scheduled post'}</CardTitle>
            <CardDescription>Select account, Pages, media, caption, and a future date/time. Scheduled jobs publish automatically when due.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm"><span className="text-muted-foreground">Account</span>
                <select className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={form.accountId} onChange={(e)=>setForm({...form, accountId:e.target.value, pageIds:[]})}>
                  <option value="">Select account...</option>
                  {accounts.map((a)=> <option key={a.id} value={a.id}>{a.accountName} ({a.connectionStatus})</option>)}
                </select>
              </label>
              <label className="text-sm"><span className="text-muted-foreground">Content type</span>
                <select className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={form.contentType} onChange={(e)=>setForm({...form, contentType:e.target.value as any, mediaIds:[]})}>
                  <option value="reel">Reel</option><option value="picture">Picture post</option><option value="story">Story (manual workflow)</option>
                </select>
              </label>
            </div>
            <div>
              <div className="text-sm text-muted-foreground mb-2">Pages (multi-select)</div>
              <div className="max-h-40 overflow-auto space-y-2 pr-1">
                {accountPages.length===0 && <p className="text-sm text-muted-foreground">No Pages for this account.</p>}
                {accountPages.map((p)=> (
                  <label key={p.id} className={`flex items-center gap-3 rounded-lg border p-2 cursor-pointer ${form.pageIds.includes(p.id)?'border-primary/40 bg-primary/5':'bg-background/30'}`}>
                    <input type="checkbox" checked={form.pageIds.includes(p.id)} onChange={()=>togglePage(p.id)} />
                    <span className="text-sm truncate flex-1">{p.pageName}</span>
                    <Badge tone={statusTone(p.connectionStatus)}>{p.connectionStatus}</Badge>
                  </label>
                ))}
              </div>
            </div>
            <div>
              <div className="text-sm text-muted-foreground mb-2">Media ({form.contentType==='picture'?'select 1-10 images':'select 1'})</div>
              <div className="grid gap-2 sm:grid-cols-2 max-h-44 overflow-auto pr-1">
                {visibleMedia.map((m)=> (
                  <button type="button" key={m.id} onClick={()=>toggleMedia(m.id)} className={`text-left rounded-lg border p-2 ${form.mediaIds.includes(m.id)?'border-primary/40 bg-primary/5':'bg-background/30 hover:bg-accent/30'}`}>
                    <div className="text-xs font-medium truncate">{m.filename}</div>
                    <div className="text-[11px] text-muted-foreground">{m.mediaType} · {(m.fileSize/1024/1024).toFixed(2)} MB</div>
                  </button>
                ))}
                {visibleMedia.length===0 && <p className="text-sm text-muted-foreground">No compatible media found.</p>}
              </div>
            </div>
            <label className="block text-sm"><span className="text-muted-foreground">Caption</span><textarea className="mt-1 min-h-[90px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={form.caption} onChange={(e)=>setForm({...form, caption:e.target.value})} placeholder="Write a caption..." /></label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm"><span className="text-muted-foreground">Hashtags</span><Input value={form.hashtags} onChange={(e)=>setForm({...form, hashtags:e.target.value})} placeholder="#superreel" /></label>
              <label className="text-sm"><span className="text-muted-foreground">Schedule time ({form.timezone})</span><Input type="datetime-local" value={form.scheduledAt} onChange={(e)=>setForm({...form, scheduledAt:e.target.value})} /></label>
            </div>
            <label className="block text-sm"><span className="text-muted-foreground">Timezone</span>
              <select className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={form.timezone} onChange={(e)=>setForm({...form, timezone:e.target.value})}>
                <option value="Asia/Phnom_Penh">Asia/Phnom_Penh (default)</option>
                <option value="UTC">UTC</option>
              </select>
            </label>
            <div className="flex gap-2 flex-wrap">
              <Button onClick={() => submit('schedule')} disabled={busy==='save'}><Plus className="h-4 w-4 mr-2" />{busy==='save'?'Saving...':(editingId?'Update schedule':'Schedule post')}</Button>
              {!editingId && <Button variant="outline" onClick={() => submit('draft')} disabled={busy==='save'}>Save draft</Button>}
              {editingId && <Button variant="outline" onClick={resetForm}>Cancel edit</Button>}
            </div>
            <p className="text-xs text-muted-foreground">Publishing uses official Meta Graph API only. Story schedules are saved as manual workflows (no fake auto-publish).</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Upcoming & issues</CardTitle><CardDescription>Upcoming scheduled posts and failed scheduled jobs.</CardDescription></CardHeader>
          <CardContent className="space-y-4">
            <div>
              <div className="text-sm font-medium mb-2">Upcoming</div>
              <div className="space-y-2 max-h-56 overflow-auto pr-1">
                {upcoming.length===0 && <p className="text-sm text-muted-foreground">No upcoming scheduled posts.</p>}
                {upcoming.map((j)=> (
                  <div key={j.id} className="rounded-md border bg-background/30 p-2">
                    <div className="flex items-center gap-2 flex-wrap"><span className={`text-[10px] px-1.5 py-0.5 rounded border ${typeColor(j.contentType)}`}>{j.contentType}</span><Badge tone={statusTone(j.status)}>{j.status}</Badge></div>
                    <div className="text-xs mt-1">{formatDateTime(j.scheduledAt)} · {j.items?.[0]?.page?.pageName || 'Page'}{(j.items?.length||0)>1?` +${j.items.length-1}`:''}</div>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <div className="text-sm font-medium mb-2">Failed scheduled jobs</div>
              <div className="space-y-2 max-h-56 overflow-auto pr-1">
                {failed.length===0 && <p className="text-sm text-muted-foreground">No failed scheduled jobs.</p>}
                {failed.map((j)=> (
                  <div key={j.id} className="rounded-md border bg-red-500/5 border-red-500/20 p-2">
                    <div className="flex items-center gap-2 flex-wrap"><span className={`text-[10px] px-1.5 py-0.5 rounded border ${typeColor(j.contentType)}`}>{j.contentType}</span><Badge tone={statusTone(j.status)}>{j.status}</Badge></div>
                    <div className="text-xs mt-1">{formatDateTime(j.scheduledAt)} · {j.items?.[0]?.page?.pageName || 'Page'}</div>
                    {j.lastError && <div className="text-[11px] text-red-300 mt-1 line-clamp-2">{j.lastError}</div>}
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex-row items-start justify-between gap-4 space-y-0 flex-wrap">
          <div>
            <CardTitle>Calendar</CardTitle>
            <CardDescription>Day / week / month view. Times shown in your local display; scheduling default is {TZ}.</CardDescription>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex rounded-md border overflow-hidden">
              {(['day','week','month'] as ViewMode[]).map((v)=> <button key={v} onClick={()=>setView(v)} className={`px-3 py-1.5 text-sm ${view===v?'bg-primary text-primary-foreground':'bg-background hover:bg-accent'}`}>{v[0].toUpperCase()+v.slice(1)}</button>)}
            </div>
            <Button variant="outline" size="sm" onClick={()=>setCursor(new Date())}>Today</Button>
            <Button variant="outline" size="icon" onClick={()=>setCursor(view==='month'?addMonths(cursor,-1):view==='week'?addWeeks(cursor,-1):addDays(cursor,-1))}><ChevronLeft className="h-4 w-4" /></Button>
            <div className="min-w-[180px] text-center text-sm font-medium">{view==='month'?format(cursor,'MMMM yyyy'):view==='week'?`${format(range.start,'MMM d')} - ${format(range.end,'MMM d, yyyy')}`:format(cursor,'EEEE, MMM d, yyyy')}</div>
            <Button variant="outline" size="icon" onClick={()=>setCursor(view==='month'?addMonths(cursor,1):view==='week'?addWeeks(cursor,1):addDays(cursor,1))}><ChevronRight className="h-4 w-4" /></Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-2 md:grid-cols-5">
            <Input placeholder="Search..." value={filter.q} onChange={(e)=>setFilter({...filter,q:e.target.value})} />
            <select className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={filter.status} onChange={(e)=>setFilter({...filter,status:e.target.value})}><option value="all">All statuses</option><option value="Scheduled">Scheduled</option><option value="Failed">Failed</option><option value="Published">Published</option><option value="Cancelled">Cancelled</option><option value="Requires Manual Action">Requires Manual Action</option></select>
            <select className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={filter.contentType} onChange={(e)=>setFilter({...filter,contentType:e.target.value})}><option value="all">All types</option><option value="reel">Reel</option><option value="picture">Picture</option><option value="story">Story</option></select>
            <select className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={filter.accountId} onChange={(e)=>setFilter({...filter,accountId:e.target.value,pageId:'all'})}><option value="all">All accounts</option>{accounts.map((a)=><option key={a.id} value={a.id}>{a.accountName}</option>)}</select>
            <div className="flex gap-2"><select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={filter.pageId} onChange={(e)=>setFilter({...filter,pageId:e.target.value})}><option value="all">All pages</option>{pages.filter((p)=>filter.accountId==='all'||p.accountId===filter.accountId).map((p)=><option key={p.id} value={p.id}>{p.pageName}</option>)}</select><Button variant="outline" onClick={load}>Apply</Button></div>
          </div>

          <div className={`grid gap-2 ${view==='day' ? 'grid-cols-1' : 'grid-cols-7'}`}>
            {view!=='day' && ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map((d)=><div key={d} className="text-xs font-medium text-muted-foreground px-2 py-1">{d}</div>)}
            {days.map((day)=> {
              const dayJobs = jobs.filter((j)=> isSameDay(new Date(j.scheduledAt), day)).filter((j)=> (filter.status==='all'||j.status===filter.status) && (filter.contentType==='all'||j.contentType===filter.contentType) && (filter.accountId==='all'||j.accountId===filter.accountId) && (filter.pageId==='all'||j.items?.some((i:any)=>i.pageId===filter.pageId)) && (!filter.q || `${j.caption||''} ${j.items?.map((i:any)=>i.page?.pageName).join(' ')}`.toLowerCase().includes(filter.q.toLowerCase())))
              const muted = view==='month' && !isSameMonth(day, cursor)
              return (
                <div key={day.toISOString()} className={`min-h-[120px] rounded-lg border p-2 ${muted?'bg-muted/20 opacity-60':'bg-background/30'} ${isSameDay(day,new Date())?'border-primary/40':''}`}>
                  <div className="flex items-center justify-between mb-2"><span className="text-xs font-medium">{format(day, view==='day' ? 'EEEE, MMM d' : 'd')}</span>{dayJobs.length>0 && <span className="text-[10px] text-muted-foreground">{dayJobs.length}</span>}</div>
                  <div className="space-y-1">
                    {dayJobs.slice(0, view==='month'?3:20).map((j)=> (
                      <button key={j.id} onClick={()=>startEdit(j)} className={`w-full text-left rounded border px-1.5 py-1 ${typeColor(j.contentType)}`}>
                        <div className="flex items-center justify-between gap-1"><span className="text-[10px] font-medium uppercase">{j.contentType}</span><span className="text-[10px]">{format(new Date(j.scheduledAt),'HH:mm')}</span></div>
                        <div className="text-[10px] truncate opacity-90">{j.items?.[0]?.page?.pageName || 'Page'}{(j.items?.length||0)>1?` +${j.items.length-1}`:''}</div>
                        <div className="text-[10px] truncate opacity-75">{j.status}</div>
                      </button>
                    ))}
                    {dayJobs.length > (view==='month'?3:20) && <div className="text-[10px] text-muted-foreground">+{dayJobs.length-(view==='month'?3:20)} more</div>}
                  </div>
                </div>
              )
            })}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Scheduled items</CardTitle><CardDescription>Edit, reschedule, or cancel. Per-page publishing results appear after execution.</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          {visibleJobs.length===0 && !loading && <p className="text-sm text-muted-foreground">No scheduled posts in this view.</p>}
          {visibleJobs.map((j)=> (
            <div key={j.id} data-testid="schedule-item" className="rounded-lg border bg-background/30 p-3">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`text-[10px] px-1.5 py-0.5 rounded border ${typeColor(j.contentType)}`}>{j.contentType}</span>
                    <Badge tone={statusTone(j.status)}>{j.status}</Badge>
                    <span className="text-xs text-muted-foreground">{formatDateTime(j.scheduledAt)} ({j.timezone || TZ})</span>
                  </div>
                  <div className="text-sm font-medium truncate">{j.account?.accountName || 'Account'} · {(j.items||[]).map((i:any)=>i.page?.pageName).filter(Boolean).join(', ')}</div>
                  {j.caption && <div className="text-xs text-muted-foreground line-clamp-2">{j.caption}</div>}
                  {j.lastError && <div className="text-xs text-red-300 line-clamp-2">{j.lastError}</div>}
                </div>
                <div className="flex gap-2 flex-wrap">
                  {['Scheduled','Failed','Requires Manual Action','Draft','Ready'].includes(j.status) && <Button size="sm" variant="outline" onClick={()=>startEdit(j)}><Edit2 className="h-3.5 w-3.5 mr-1" />Edit</Button>}
                  {j.status !== 'Cancelled' && j.status !== 'Published' && j.status !== 'Uploading' && <Button size="sm" variant="ghost" disabled={busy===`cancel:${j.id}`} onClick={()=>cancelJob(j.id)}><XCircle className="h-3.5 w-3.5 mr-1" />Cancel</Button>}
                </div>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}
