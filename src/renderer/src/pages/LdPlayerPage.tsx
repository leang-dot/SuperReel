import { useEffect, useMemo, useRef, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import {
  Gamepad2,
  Play,
  Square,
  RefreshCw,
  Unlink,
  Plus,
  Trash2,
  Download,
  FolderOpen,
  Video,
  AlertTriangle,
  CheckCircle2,
  Settings2,
  Monitor,
  Zap,
  Camera,
  RotateCcw
} from 'lucide-react'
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

type Message = { tone: NoticeTone; text: string }

type RunnerState = {
  running: boolean
  processing: boolean
  lastTickAt: string | null
  lastError: string | null
  processed: number
  failed: number
}

function statusTone(s: string): 'info' | 'success' | 'warning' | 'danger' {
  if (s === 'online') return 'success'
  if (s === 'busy' || s === 'posting') return 'info'
  if (s === 'error' || s === 'failed') return 'danger'
  if (s === 'posted') return 'success'
  if (s === 'pending' || s === 'queued') return 'warning'
  return 'info'
}

function statusLabel(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ')
}

export default function LdPlayerPage() {
  const { refreshKey, setRefreshing } = useOutletContext<LayoutContext>()

  const [setup, setSetup] = useState<{ installed: boolean; consolePath: string | null; version: string | null } | null>(null)
  const [emulators, setEmulators] = useState<any[]>([])
  const [accounts, setAccounts] = useState<any[]>([])
  const [pages, setPages] = useState<any[]>([])
  const [mediaFiles, setMediaFiles] = useState<any[]>([])
  const [runner, setRunner] = useState<RunnerState | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<Message | null>(null)
  const [pathInput, setPathInput] = useState('')
  const [runLog, setRunLog] = useState<string[] | null>(null)

  const pollRef = useRef<ReturnType<typeof setInterval>>()

  const [jobForm, setJobForm] = useState<{
    emulatorId: string
    pageId: string
    mediaSource: 'library' | 'url'
    mediaId: string
    mediaUrl: string
    caption: string
    hashtags: string
  }>({ emulatorId: '', pageId: '', mediaSource: 'library', mediaId: '', mediaUrl: '', caption: '', hashtags: '' })
  const [showJobForm, setShowJobForm] = useState(false)

  async function load() {
    setLoading(true)
    setRefreshing(true)
    try {
      const [s, e, a, p, m, r] = await Promise.all([
        api.ldSetup(),
        api.ldEmulators(),
        api.accounts(),
        api.pages(),
        api.mediaFiles({ type: 'video' }),
        api.ldRunnerState()
      ])
      setSetup(s)
      setEmulators(e)
      setAccounts(a)
      setPages(p)
      setMediaFiles(m)
      setRunner(r)
    } catch (e: any) {
      setMsg({ tone: 'danger', text: e.message || 'Failed to load' })
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  useEffect(() => { load() }, [refreshKey])

  // Poll runner state + emulators while runner is active
  useEffect(() => {
    if (runner?.running) {
      pollRef.current = setInterval(async () => {
        try {
          const [r, e] = await Promise.all([api.ldRunnerState(), api.ldEmulators()])
          setRunner(r)
          setEmulators(e)
        } catch {}
      }, 5000)
    }
    return () => { if (pollRef.current) clearInterval(pollRef.current) }
  }, [runner?.running])

  async function handleSetPath() {
    if (!pathInput.trim()) return
    setBusy('path')
    try {
      await api.ldSetPath(pathInput.trim())
      setMsg({ tone: 'success', text: 'LDPlayer path saved' })
      await load()
    } catch (e: any) {
      setMsg({ tone: 'danger', text: e.message })
    } finally { setBusy(null) }
  }

  async function handleSync() {
    setBusy('sync')
    try {
      const ems = await api.ldSyncEmulators()
      setEmulators(ems)
      setMsg({ tone: 'success', text: `Found ${ems.length} emulator(s)` })
    } catch (e: any) {
      setMsg({ tone: 'danger', text: e.message })
    } finally { setBusy(null) }
  }

  async function handleLaunch(index: number) {
    setBusy(`launch-${index}`)
    try {
      await api.ldLaunchEmulator(index)
      setMsg({ tone: 'success', text: `LDPlayer ${index} starting...` })
      setTimeout(() => handleSync(), 3000)
    } catch (e: any) {
      setMsg({ tone: 'danger', text: e.message })
    } finally { setBusy(null) }
  }

  async function handleQuit(index: number) {
    setBusy(`quit-${index}`)
    try {
      await api.ldQuitEmulator(index)
      setMsg({ tone: 'success', text: `LDPlayer ${index} stopped` })
      setTimeout(() => handleSync(), 1000)
    } catch (e: any) {
      setMsg({ tone: 'danger', text: e.message })
    } finally { setBusy(null) }
  }

  async function handleLink(emulatorId: string, accountId: string | null) {
    setBusy(`link-${emulatorId}`)
    try {
      await api.ldLinkAccount(emulatorId, accountId)
      await load()
      setMsg({ tone: 'success', text: accountId ? 'Account linked' : 'Account unlinked' })
    } catch (e: any) {
      setMsg({ tone: 'danger', text: e.message })
    } finally { setBusy(null) }
  }

  async function handleCreateJob() {
    if (!jobForm.emulatorId || !jobForm.pageId) return
    if (jobForm.mediaSource === 'library' && !jobForm.mediaId) return setMsg({ tone: 'warning', text: 'Pick a video from the library' })
    if (jobForm.mediaSource === 'url' && !jobForm.mediaUrl.trim()) return setMsg({ tone: 'warning', text: 'Enter a video URL' })

    setBusy('create-job')
    try {
      await api.ldCreateJob({
        emulatorId: jobForm.emulatorId,
        pageId: jobForm.pageId,
        mediaId: jobForm.mediaSource === 'library' ? jobForm.mediaId : null,
        mediaUrl: jobForm.mediaSource === 'url' ? jobForm.mediaUrl.trim() : null,
        caption: jobForm.caption,
        hashtags: jobForm.hashtags
      })
      setMsg({ tone: 'success', text: 'Post job created' })
      setJobForm({ emulatorId: '', pageId: '', mediaSource: 'library', mediaId: '', mediaUrl: '', caption: '', hashtags: '' })
      setShowJobForm(false)
      await load()
    } catch (e: any) {
      setMsg({ tone: 'danger', text: e.message })
    } finally { setBusy(null) }
  }

  async function handleDeleteJob(id: string) {
    setBusy(`del-${id}`)
    try {
      await api.ldDeleteJob(id)
      setMsg({ tone: 'success', text: 'Post job removed' })
      await load()
    } catch (e: any) {
      setMsg({ tone: 'danger', text: e.message })
    } finally { setBusy(null) }
  }

  async function handleRunJob(id: string) {
    setBusy(`run-${id}`)
    setRunLog(null)
    try {
      const result = await api.ldRunJob(id)
      setRunLog(result.steps || null)
      if (result.success) {
        setMsg({ tone: 'success', text: 'Post completed successfully' })
      } else {
        setMsg({ tone: 'danger', text: result.error || 'Post failed' })
      }
      await load()
    } catch (e: any) {
      setMsg({ tone: 'danger', text: e.message })
    } finally { setBusy(null) }
  }

  async function handleStartRunner() {
    setBusy('runner')
    try {
      const r = await api.ldRunnerStart()
      setRunner(r)
      setMsg({ tone: 'success', text: 'Job runner started — it will process pending jobs automatically' })
    } catch (e: any) {
      setMsg({ tone: 'danger', text: e.message })
    } finally { setBusy(null) }
  }

  async function handleStopRunner() {
    setBusy('runner')
    try {
      const r = await api.ldRunnerStop()
      setRunner(r)
      setMsg({ tone: 'info', text: 'Job runner stopped' })
    } catch (e: any) {
      setMsg({ tone: 'danger', text: e.message })
    } finally { setBusy(null) }
  }

  async function handleRunTick() {
    setBusy('tick')
    try {
      const result = await api.ldRunnerTick()
      setMsg({ tone: 'success', text: `Processed ${result.processed}, skipped ${result.skipped}, errors ${result.errors}` })
      await load()
    } catch (e: any) {
      setMsg({ tone: 'danger', text: e.message })
    } finally { setBusy(null) }
  }

  async function handleScreenshot(index: number) {
    setBusy(`screenshot-${index}`)
    try {
      const result = await api.ldScreenshot(index)
      setMsg({ tone: 'success', text: `Screenshot saved: ${result.path}` })
    } catch (e: any) {
      setMsg({ tone: 'danger', text: e.message })
    } finally { setBusy(null) }
  }

  const pagesForEmulator = useMemo(() => {
    if (!jobForm.emulatorId) return []
    const emu = emulators.find((e) => e.id === jobForm.emulatorId)
    if (!emu?.accountId) return []
    return pages.filter((p: any) => p.accountId === emu.accountId)
  }, [jobForm.emulatorId, emulators, pages])

  const allJobs = useMemo(() =>
    emulators.flatMap((e: any) => (e.postJobs || []).map((j: any) => ({ ...j, emulatorName: e.name, emulatorIndex: e.index })))
  , [emulators])

  const pendingCount = allJobs.filter((j: any) => j.status === 'pending' || j.status === 'queued').length

  if (loading && !setup) {
    return (
      <>
        <PageHeader title="LDPlayer Manager" subtitle="Manage emulators, assign videos to Pages, and automate posting" />
        <p className="text-sm text-muted-foreground">Loading...</p>
      </>
    )
  }

  return (
    <>
      <PageHeader title="LDPlayer Manager" subtitle="Manage emulators, assign videos to Pages, and automate posting">
        <Button size="sm" variant="outline" onClick={handleSync} disabled={busy === 'sync' || !setup?.installed}>
          <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${busy === 'sync' ? 'animate-spin' : ''}`} /> Scan emulators
        </Button>
      </PageHeader>

      {msg && <Notice tone={msg.tone} onDismiss={() => setMsg(null)}>{msg.text}</Notice>}

      {/* Runner status dashboard */}
      {setup?.installed && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2 text-base">
                <Zap className="h-4 w-4" /> Job Runner
              </CardTitle>
              <Badge variant="outline" className={`text-xs ${runner?.running ? 'border-emerald-500/30 text-emerald-400' : 'border-border text-muted-foreground'}`}>
                {runner?.running ? (runner.processing ? 'Processing...' : 'Running') : 'Stopped'}
              </Badge>
            </div>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex gap-2">
                {!runner?.running ? (
                  <Button size="sm" onClick={handleStartRunner} disabled={busy === 'runner' || pendingCount === 0}>
                    <Play className="mr-1.5 h-3.5 w-3.5" /> Start runner
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={handleStopRunner} disabled={busy === 'runner'}>
                    <Square className="mr-1.5 h-3.5 w-3.5" /> Stop runner
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={handleRunTick} disabled={busy === 'tick'}>
                  <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> Run once
                </Button>
              </div>

              <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
                <span>{pendingCount} pending</span>
                <span className="text-emerald-400">{runner?.processed || 0} posted</span>
                <span className="text-red-400">{runner?.failed || 0} failed</span>
                {runner?.lastTickAt && <span>Last tick: {new Date(runner.lastTickAt).toLocaleTimeString()}</span>}
              </div>
            </div>
            {runner?.lastError && (
              <p className="mt-2 flex items-start gap-1.5 text-xs text-red-400"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{runner.lastError}</p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Setup */}
      {!setup?.installed && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Settings2 className="h-5 w-5" /> LDPlayer Setup</CardTitle>
            <CardDescription>
              SuperReel needs to know where LDPlayer is installed. Enter the path to <code className="text-xs rounded bg-muted px-1.5 py-0.5">ldconsole.exe</code> below, or install LDPlayer and SuperReel will find it automatically.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex gap-2">
              <Input
                placeholder="C:\LDPlayer\LDPlayer9\ldconsole.exe"
                value={pathInput}
                onChange={(e) => setPathInput(e.target.value)}
                className="flex-1"
              />
              <Button onClick={handleSetPath} disabled={busy === 'path' || !pathInput.trim()}>
                Save path
              </Button>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">Common location: <code className="rounded bg-muted px-1 py-0.5">C:\LDPlayer\LDPlayer9\ldconsole.exe</code></p>
          </CardContent>
        </Card>
      )}

      {setup?.installed && !emulators.length && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><CheckCircle2 className="h-5 w-5 text-emerald-400" /> LDPlayer Detected</CardTitle>
            <CardDescription>
              {setup.consolePath && <span className="font-mono text-xs">{setup.consolePath}</span>}
              {setup.version && <span className="ml-2 text-xs text-muted-foreground">v{setup.version}</span>}
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      {/* Emulators */}
      <div>
        <h2 className="mb-3 text-lg font-semibold">Emulators</h2>
        {emulators.length === 0 ? (
          <EmptyState
            icon={Monitor}
            title="No emulators found"
            description={setup?.installed ? 'Click "Scan emulators" to detect your LDPlayer instances.' : 'Set up LDPlayer above to get started.'}
            action={setup?.installed ? <Button size="sm" variant="outline" onClick={handleSync}><RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Scan now</Button> : undefined}
          />
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {emulators.map((emu: any) => (
              <Card key={emu.id}>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <CardTitle className="flex items-center gap-2 text-base">
                      <Gamepad2 className="h-4 w-4" />
                      {emu.name}
                      <span className="text-xs text-muted-foreground">#{emu.index}</span>
                    </CardTitle>
                    <Badge variant="outline" className={`text-xs ${statusTone(emu.status) === 'success' ? 'border-emerald-500/30 text-emerald-400' : statusTone(emu.status) === 'info' ? 'border-blue-500/30 text-blue-400' : statusTone(emu.status) === 'danger' ? 'border-red-500/30 text-red-400' : 'border-border text-muted-foreground'}`}>
                      {statusLabel(emu.status)}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  {/* Account link */}
                  <div className="flex items-center gap-2">
                    <Select
                      value={emu.accountId || ''}
                      onChange={(e) => handleLink(emu.id, e.target.value || null)}
                      disabled={!!busy}
                      className="flex-1 text-sm"
                    >
                      <option value="">No account linked</option>
                      {accounts.map((a: any) => (
                        <option key={a.id} value={a.id}>{a.accountName}</option>
                      ))}
                    </Select>
                    {emu.accountId && (
                      <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" title="Unlink" onClick={() => handleLink(emu.id, null)} disabled={!!busy}>
                        <Unlink className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>

                  {emu.account && (
                    <div className="text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">{emu.account.accountName}</span>
                      {' — '}
                      {pages.filter((p: any) => p.accountId === emu.accountId).length} Page(s)
                    </div>
                  )}

                  {/* Post jobs for this emulator */}
                  {(emu.postJobs || []).length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-xs font-medium text-muted-foreground">Post Queue ({emu.postJobs.length})</p>
                      {emu.postJobs.map((job: any) => (
                        <div key={job.id} className="flex items-center justify-between gap-2 rounded-md border bg-muted/30 px-2.5 py-1.5 text-xs">
                          <div className="min-w-0 flex-1">
                            <span className="font-medium">{job.page?.pageName || 'Unknown Page'}</span>
                            {job.media && <span className="ml-1.5 text-muted-foreground">{job.media.originalName || job.media.filename}</span>}
                            {job.mediaUrl && !job.media && <span className="ml-1.5 text-muted-foreground">URL download</span>}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <Badge variant="outline" className="text-[10px]">{statusLabel(job.status)}</Badge>
                            {(job.status === 'pending' || job.status === 'failed') && emu.status === 'online' && (
                              <Button size="icon" variant="ghost" className="h-6 w-6" title="Run now" onClick={() => handleRunJob(job.id)} disabled={!!busy}>
                                <Play className="h-3 w-3" />
                              </Button>
                            )}
                            <Button size="icon" variant="ghost" className="h-6 w-6" onClick={() => handleDeleteJob(job.id)} disabled={!!busy}>
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Controls */}
                  <div className="flex gap-2 pt-1">
                    {emu.status === 'offline' ? (
                      <Button size="sm" variant="outline" className="flex-1" onClick={() => handleLaunch(emu.index)} disabled={!!busy}>
                        <Play className="mr-1.5 h-3.5 w-3.5" /> Start
                      </Button>
                    ) : (
                      <>
                        <Button size="sm" variant="outline" className="flex-1" onClick={() => handleQuit(emu.index)} disabled={!!busy}>
                          <Square className="mr-1.5 h-3.5 w-3.5" /> Stop
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => handleScreenshot(emu.index)} disabled={!!busy} title="Screenshot">
                          <Camera className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    )}
                    <Button
                      size="sm"
                      className="flex-1"
                      onClick={() => { setJobForm((f) => ({ ...f, emulatorId: emu.id })); setShowJobForm(true) }}
                      disabled={!emu.accountId || !!busy}
                    >
                      <Plus className="mr-1.5 h-3.5 w-3.5" /> Assign video
                    </Button>
                  </div>

                  {emu.lastError && (
                    <p className="flex items-start gap-1.5 text-xs text-red-400"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{emu.lastError}</p>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* New post job form */}
      {showJobForm && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Video className="h-5 w-5" /> Assign a Video to a Page</CardTitle>
            <CardDescription>Pick the emulator, choose a Page, then select a video from your library or enter a download link.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-sm font-medium">Emulator</label>
                <Select value={jobForm.emulatorId} onChange={(e) => setJobForm((f) => ({ ...f, emulatorId: e.target.value, pageId: '' }))}>
                  <option value="">Select emulator...</option>
                  {emulators.filter((e: any) => e.accountId).map((e: any) => (
                    <option key={e.id} value={e.id}>{e.name} — {e.account?.accountName || 'No account'}</option>
                  ))}
                </Select>
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium">Facebook Page</label>
                <Select value={jobForm.pageId} onChange={(e) => setJobForm((f) => ({ ...f, pageId: e.target.value }))}>
                  <option value="">Select page...</option>
                  {pagesForEmulator.map((p: any) => (
                    <option key={p.id} value={p.id}>{p.pageName}</option>
                  ))}
                </Select>
                {jobForm.emulatorId && pagesForEmulator.length === 0 && (
                  <p className="mt-1 text-xs text-amber-400">No Pages found for this account. Sync the account first.</p>
                )}
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-medium">Video source</label>
              <div className="flex gap-2">
                <Button size="sm" variant={jobForm.mediaSource === 'library' ? 'default' : 'outline'} onClick={() => setJobForm((f) => ({ ...f, mediaSource: 'library', mediaUrl: '' }))}>
                  <FolderOpen className="mr-1.5 h-3.5 w-3.5" /> From library
                </Button>
                <Button size="sm" variant={jobForm.mediaSource === 'url' ? 'default' : 'outline'} onClick={() => setJobForm((f) => ({ ...f, mediaSource: 'url', mediaId: '' }))}>
                  <Download className="mr-1.5 h-3.5 w-3.5" /> From URL
                </Button>
              </div>
            </div>

            {jobForm.mediaSource === 'library' && (
              <div>
                <label className="mb-1.5 block text-sm font-medium">Video file</label>
                <Select value={jobForm.mediaId} onChange={(e) => setJobForm((f) => ({ ...f, mediaId: e.target.value }))}>
                  <option value="">Select video...</option>
                  {mediaFiles.map((m: any) => (
                    <option key={m.id} value={m.id}>
                      {m.originalName || m.filename}{m.duration ? ` (${Math.round(m.duration)}s)` : ''}
                    </option>
                  ))}
                </Select>
                {mediaFiles.length === 0 && <p className="mt-1 text-xs text-muted-foreground">No videos in your media library. Import some first.</p>}
              </div>
            )}

            {jobForm.mediaSource === 'url' && (
              <div>
                <label className="mb-1.5 block text-sm font-medium">Video download URL</label>
                <Input placeholder="https://example.com/video.mp4" value={jobForm.mediaUrl} onChange={(e) => setJobForm((f) => ({ ...f, mediaUrl: e.target.value }))} />
                <p className="mt-1 text-xs text-muted-foreground">Direct link to a video file. SuperReel will download it before posting.</p>
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-sm font-medium">Caption</label>
              <Textarea placeholder="Write a caption for this post..." value={jobForm.caption} onChange={(e) => setJobForm((f) => ({ ...f, caption: e.target.value }))} rows={3} />
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-medium">Hashtags</label>
              <Input placeholder="#superreel #video #facebook" value={jobForm.hashtags} onChange={(e) => setJobForm((f) => ({ ...f, hashtags: e.target.value }))} />
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setShowJobForm(false)}>Cancel</Button>
              <Button onClick={handleCreateJob} disabled={busy === 'create-job' || !jobForm.emulatorId || !jobForm.pageId}>
                <Plus className="mr-1.5 h-3.5 w-3.5" /> Create post job
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Run log */}
      {runLog && runLog.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm">Automation Log</CardTitle>
              <Button size="sm" variant="ghost" onClick={() => setRunLog(null)} className="h-7 text-xs">Dismiss</Button>
            </div>
          </CardHeader>
          <CardContent>
            <div className="max-h-48 overflow-y-auto rounded bg-muted/50 p-3 font-mono text-xs leading-relaxed">
              {runLog.map((line, i) => <div key={i} className={line.includes('Error') || line.includes('not found') ? 'text-red-400' : line.includes('completed') || line.includes('success') ? 'text-emerald-400' : 'text-muted-foreground'}>{line}</div>)}
            </div>
          </CardContent>
        </Card>
      )}

      {/* All jobs overview */}
      {allJobs.length > 0 && (
        <div>
          <h2 className="mb-3 text-lg font-semibold">All Post Jobs</h2>
          <Card>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="px-4 py-2.5 font-medium">Emulator</th>
                      <th className="px-4 py-2.5 font-medium">Page</th>
                      <th className="px-4 py-2.5 font-medium">Video</th>
                      <th className="px-4 py-2.5 font-medium">Caption</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="px-4 py-2.5 font-medium"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {allJobs.map((job: any) => (
                      <tr key={job.id} className="border-b last:border-0 hover:bg-muted/30">
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <span className="font-medium">{job.emulatorName}</span>
                          <span className="ml-1 text-xs text-muted-foreground">#{job.emulatorIndex}</span>
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">{job.page?.pageName || '—'}</td>
                        <td className="px-4 py-2.5 max-w-[200px] truncate">
                          {job.media ? (job.media.originalName || job.media.filename) : job.mediaUrl ? 'URL download' : '—'}
                        </td>
                        <td className="px-4 py-2.5 max-w-[200px] truncate text-muted-foreground">{job.caption || '—'}</td>
                        <td className="px-4 py-2.5">
                          <Badge variant="outline" className={`text-xs ${statusTone(job.status) === 'success' ? 'border-emerald-500/30 text-emerald-400' : statusTone(job.status) === 'danger' ? 'border-red-500/30 text-red-400' : statusTone(job.status) === 'warning' ? 'border-amber-500/30 text-amber-400' : 'border-border'}`}>
                            {statusLabel(job.status)}
                          </Badge>
                          {job.lastError && <p className="mt-0.5 text-[10px] text-red-400 max-w-[200px] truncate">{job.lastError}</p>}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex gap-1">
                            {(job.status === 'pending' || job.status === 'failed') && (
                              <Button size="icon" variant="ghost" className="h-7 w-7" title="Run now" onClick={() => handleRunJob(job.id)} disabled={!!busy}>
                                <Play className="h-3.5 w-3.5" />
                              </Button>
                            )}
                            <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => handleDeleteJob(job.id)} disabled={!!busy}>
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </>
  )
}
