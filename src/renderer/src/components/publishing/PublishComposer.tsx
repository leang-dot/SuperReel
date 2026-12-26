import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, Clock3, ExternalLink, FileVideo2, Image as ImageIcon, Loader2, RefreshCw, Send } from 'lucide-react'
import { api } from '@/lib/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { EmptyState } from '@/components/EmptyState'
import { formatDateTime, statusTone } from '@/lib/utils'

type Props = { contentType: 'reel' | 'picture' | 'story' }

export function PublishComposer({ contentType }: Props) {
  const [accounts, setAccounts] = useState<any[]>([])
  const [pages, setPages] = useState<any[]>([])
  const [media, setMedia] = useState<any[]>([])
  const [jobs, setJobs] = useState<any[]>([])
  const [capabilities, setCapabilities] = useState<any>(null)
  const [accountId, setAccountId] = useState('')
  const [selectedPageIds, setSelectedPageIds] = useState<string[]>([])
  const [selectedMediaIds, setSelectedMediaIds] = useState<string[]>([])
  const [caption, setCaption] = useState('')
  const [hashtags, setHashtags] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmChecked, setConfirmChecked] = useState(false)

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const [a, p, m, c, j] = await Promise.all([
        api.accounts(),
        api.pages(),
        api.mediaFiles({ type: contentType === 'reel' ? 'video' : contentType === 'picture' ? 'image' : undefined }),
        api.publishCapabilities(),
        api.publishJobs({ contentType })
      ])
      setAccounts(a)
      setPages(p)
      setMedia(m)
      setCapabilities(c)
      setJobs(j)
      const preferred = accountId && a.some((x: any) => x.id === accountId) ? accountId : (a.find((x: any) => x.connectionStatus === 'connected')?.id || a[0]?.id || '')
      setAccountId(preferred)
    } catch (e: any) {
      setError(e.message || 'Failed to load publishing data')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [contentType]) // eslint-disable-line react-hooks/exhaustive-deps

  const accountPages = useMemo(() => pages.filter((p) => p.accountId === accountId), [pages, accountId])
  const selectedPages = useMemo(() => accountPages.filter((p) => selectedPageIds.includes(p.id)), [accountPages, selectedPageIds])
  const selectedMedia = useMemo(() => media.filter((m) => selectedMediaIds.includes(m.id)), [media, selectedMediaIds])
  const cap = capabilities?.[contentType === 'reel' ? 'reels' : contentType === 'picture' ? 'pictures' : 'stories']
  const storyManual = contentType === 'story' && cap && cap.supported === false

  useEffect(() => {
    setSelectedPageIds((ids) => ids.filter((id) => accountPages.some((p) => p.id === id)))
  }, [accountId]) // eslint-disable-line react-hooks/exhaustive-deps

  function togglePage(id: string) {
    setSelectedPageIds((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id])
  }
  function toggleMedia(id: string) {
    if (contentType === 'picture') {
      setSelectedMediaIds((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id].slice(0, 10))
    } else {
      setSelectedMediaIds((prev) => prev.includes(id) ? [] : [id])
    }
  }

  const validation = useMemo(() => {
    if (!accountId) return 'Select a connected account.'
    if (selectedPageIds.length === 0) return 'Select at least one Page.'
    if (contentType === 'reel' && selectedMediaIds.length !== 1) return 'Select exactly one video.'
    if (contentType === 'picture' && selectedMediaIds.length < 1) return 'Select at least one image.'
    if (contentType === 'picture' && selectedMediaIds.length > 10) return 'Select up to 10 images.'
    if (contentType === 'story' && selectedMediaIds.length !== 1) return 'Select one image or video for the Story workflow.'
    return null
  }, [accountId, selectedPageIds, selectedMediaIds, contentType])

  async function createJob(mode: 'draft' | 'ready') {
    setBusy(mode)
    setError(null)
    setNotice(null)
    try {
      const job = await api.createPublishJob({
        accountId,
        pageIds: selectedPageIds,
        contentType,
        mediaIds: selectedMediaIds,
        caption,
        hashtags,
        mode
      })
      setJobs((prev) => [job, ...prev.filter((j) => j.id !== job.id)])
      setConfirmChecked(false)
      setNotice(mode === 'draft' ? 'Draft saved in the publishing queue.' : storyManual ? 'Story workflow saved as "Requires Manual Action". SuperReel did not publish it.' : 'Publishing job created. Review the preview, then confirm publishing.')
      return job
    } catch (e: any) {
      setError(e.message || 'Failed to create publishing job')
      return null
    } finally {
      setBusy(null)
    }
  }

  async function publishNow() {
    if (!confirmChecked) { setError('Check the confirmation box before publishing.'); return }
    const job = await createJob('ready')
    if (!job || storyManual) return
    setBusy('publish')
    setError(null)
    try {
      const result = await api.publishJobNow(job.id, true)
      setJobs((prev) => [result, ...prev.filter((j) => j.id !== result.id)])
      const published = result.items?.filter((i: any) => i.status === 'Published').length || 0
      const failed = result.items?.filter((i: any) => i.status === 'Failed').length || 0
      setNotice(`Publishing finished. ${published} published, ${failed} failed.`)
    } catch (e: any) {
      setError(e.message || 'Publishing failed')
      await load()
    } finally {
      setBusy(null)
    }
  }

  async function retry(jobId: string) {
    if (!confirmChecked) { setError('Check the confirmation box before retrying.'); return }
    setBusy(`retry:${jobId}`)
    setError(null)
    try {
      const result = await api.retryPublishJob(jobId, true)
      setJobs((prev) => [result, ...prev.filter((j) => j.id !== result.id)])
      setNotice('Retry finished. Check per-Page results below.')
    } catch (e: any) { setError(e.message) } finally { setBusy(null) }
  }

  async function cancel(jobId: string) {
    setBusy(`cancel:${jobId}`)
    try {
      const result = await api.cancelPublishJob(jobId)
      setJobs((prev) => [result, ...prev.filter((j) => j.id !== result.id)])
    } catch (e: any) { setError(e.message) } finally { setBusy(null) }
  }

  async function markManual(jobId: string) {
    setBusy(`manual:${jobId}`)
    try {
      const result = await api.markStoryManualComplete(jobId, 'Marked manually completed by user after publishing in Facebook/Meta tools.')
      setJobs((prev) => [result, ...prev.filter((j) => j.id !== result.id)])
      setNotice('Story marked as manually completed. No Meta API publish was claimed.')
    } catch (e: any) { setError(e.message) } finally { setBusy(null) }
  }

  const title = contentType === 'reel' ? 'Reels Manager' : contentType === 'picture' ? 'Post Manager' : 'Story Manager'
  const subtitle = contentType === 'reel'
    ? 'Publish Reels to authorized Facebook Pages with real Meta Graph API calls.'
    : contentType === 'picture'
      ? 'Publish single or multi-image posts to authorized Facebook Pages.'
      : 'Prepare Story content. Facebook Page Stories are not published via the Graph API in this app; manual completion is tracked honestly.'

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div>
          <h2 className="page-title">{title}</h2>
          <p className="page-subtitle">{subtitle}</p>
        </div>
        <Button variant="outline" onClick={load}><RefreshCw className={`h-4 w-4 mr-2 ${loading ? 'animate-spin' : ''}`} />Refresh</Button>
      </div>

      {error && <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">{error}</div>}
      {notice && <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">{notice}</div>}

      {cap && (
        <Card className={cap.supported ? 'border-emerald-500/20 bg-emerald-500/5' : 'border-amber-500/20 bg-amber-500/5'}>
          <CardContent className="p-4 flex items-start gap-3">
            <div className={`mt-0.5 h-8 w-8 rounded-md flex items-center justify-center ${cap.supported ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-400'}`}>
              {cap.supported ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">{cap.supported ? 'Official Meta API supported' : 'Manual workflow required'}</p>
              <p className="text-sm text-muted-foreground mt-0.5">{cap.reason || cap.notes?.[0]}</p>
              {cap.endpoint && <p className="text-xs text-muted-foreground mt-1">Endpoint: <code className="px-1 py-0.5 rounded bg-background/60">{cap.endpoint}</code></p>}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 xl:grid-cols-[1.1fr_0.9fr]">
        <Card>
          <CardHeader>
            <CardTitle>1. Select account and Pages</CardTitle>
            <CardDescription>Only Pages belonging to the selected connected account can be published to.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <label className="block text-sm">
              <span className="text-muted-foreground">Account</span>
              <select className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                <option value="">Select account...</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.accountName} ({a.connectionStatus})</option>)}
              </select>
            </label>
            <div className="space-y-2 max-h-56 overflow-auto pr-1">
              {accountPages.length === 0 && <p className="text-sm text-muted-foreground">No Pages for this account. Sync Pages in Accounts/Pages first.</p>}
              {accountPages.map((p) => {
                const checked = selectedPageIds.includes(p.id)
                return (
                  <label key={p.id} className={`flex items-center gap-3 rounded-lg border p-3 cursor-pointer ${checked ? 'border-primary/40 bg-primary/5' : 'bg-background/30'}`}>
                    <input type="checkbox" checked={checked} onChange={() => togglePage(p.id)} />
                    {p.profilePictureUrl ? <img src={p.profilePictureUrl} alt="" className="h-8 w-8 rounded-full border object-cover" referrerPolicy="no-referrer" /> : <div className="h-8 w-8 rounded-full bg-blue-500/10 text-blue-400 flex items-center justify-center text-xs font-semibold">{(p.pageName||'P').slice(0,1)}</div>}
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium truncate">{p.pageName}</div>
                      <div className="text-[11px] text-muted-foreground truncate">{p.pageId}</div>
                    </div>
                    <Badge tone={statusTone(p.connectionStatus)}>{p.connectionStatus}</Badge>
                  </label>
                )
              })}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>2. Select media</CardTitle>
            <CardDescription>{contentType === 'picture' ? 'Choose one or more images. Multi-image posts use Meta attached_media.' : contentType === 'reel' ? 'Choose one video for the Reel.' : 'Choose one image or video for the manual Story workflow.'}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-3 sm:grid-cols-2 max-h-[360px] overflow-auto pr-1">
              {media.length === 0 && <p className="text-sm text-muted-foreground">No compatible media found. Import media in Media Library.</p>}
              {media.map((m) => {
                const checked = selectedMediaIds.includes(m.id)
                return (
                  <button key={m.id} type="button" onClick={() => toggleMedia(m.id)} className={`text-left rounded-lg border p-2 ${checked ? 'border-primary/40 bg-primary/5' : 'bg-background/30 hover:bg-accent/30'}`}>
                    <div className="aspect-video rounded-md bg-muted overflow-hidden flex items-center justify-center">
                      {m.mediaType === 'image'
                        ? <img src={api.mediaFileContentUrl(m.id)} alt="" className="h-full w-full object-cover" />
                        : <div className="flex flex-col items-center gap-2 text-muted-foreground"><FileVideo2 className="h-7 w-7" /><span className="text-[11px]">Video</span></div>}
                    </div>
                    <div className="mt-2 flex items-start gap-2">
                      <input type="checkbox" checked={checked} readOnly className="mt-0.5" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate">{m.filename}</div>
                        <div className="text-[11px] text-muted-foreground">{m.mediaType} • {(m.fileSize/1024/1024).toFixed(2)} MB</div>
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.1fr_0.9fr]">
        <Card>
          <CardHeader>
            <CardTitle>3. Caption and preview</CardTitle>
            <CardDescription>Review everything before publishing. Nothing is sent to Meta until you confirm.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <label className="block text-sm">
              <span className="text-muted-foreground">Caption / message</span>
              <textarea className="mt-1 min-h-[110px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="Write a caption..." />
            </label>
            <label className="block text-sm">
              <span className="text-muted-foreground">Hashtags (optional)</span>
              <input className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={hashtags} onChange={(e) => setHashtags(e.target.value)} placeholder="#superreel #facebook" />
            </label>

            <div className="rounded-lg border bg-background/30 p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-medium">Publishing preview</p>
                <Badge tone={storyManual ? 'warning' : 'muted'}>{storyManual ? 'Manual action' : 'Will call Meta API'}</Badge>
              </div>
              <div className="text-sm text-muted-foreground space-y-1">
                <div><span className="text-foreground">Account:</span> {accounts.find((a)=>a.id===accountId)?.accountName || '—'}</div>
                <div><span className="text-foreground">Pages:</span> {selectedPages.length ? selectedPages.map((p)=>p.pageName).join(', ') : '—'}</div>
                <div><span className="text-foreground">Media:</span> {selectedMedia.length ? selectedMedia.map((m)=>m.filename).join(', ') : '—'}</div>
                <div><span className="text-foreground">Type:</span> {contentType}</div>
              </div>
              {selectedMedia[0] && selectedMedia[0].mediaType === 'image' && (
                <img src={api.mediaFileContentUrl(selectedMedia[0].id)} alt="Preview" className="max-h-56 rounded-md border object-contain bg-black/20" />
              )}
              {selectedMedia[0] && selectedMedia[0].mediaType === 'video' && (
                <video src={api.mediaFileContentUrl(selectedMedia[0].id)} controls className="max-h-56 rounded-md border bg-black/20" />
              )}
            </div>

            <label className="flex items-start gap-3 rounded-lg border p-3 bg-background/20">
              <input type="checkbox" className="mt-1" checked={confirmChecked} onChange={(e)=>setConfirmChecked(e.target.checked)} />
              <span className="text-sm text-muted-foreground">
                I confirm I want to {storyManual ? 'create this manual Story workflow' : `publish this ${contentType} to the selected Page(s)`}. I understand results are recorded per Page and failures do not count as success.
              </span>
            </label>

            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => createJob('draft')} disabled={!!busy || !!validation}>{busy === 'draft' ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}Save draft</Button>
              {storyManual ? (
                <Button onClick={() => createJob('ready')} disabled={!!busy || !!validation}>{busy === 'ready' ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Clock3 className="h-4 w-4 mr-2" />}Create manual workflow</Button>
              ) : (
                <Button onClick={publishNow} disabled={!!busy || !!validation}>{busy === 'publish' || busy === 'ready' ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Send className="h-4 w-4 mr-2" />}Publish now</Button>
              )}
            </div>
            {validation && <p className="text-xs text-amber-300">{validation}</p>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Recent jobs</CardTitle>
            <CardDescription>Per-Page status, errors, retries, and history.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 max-h-[620px] overflow-auto pr-1">
            {jobs.length === 0 && <EmptyState title="No publishing jobs yet" description="Create a draft or publish to see job status here." />}
            {jobs.map((job) => (
              <div key={job.id} className="rounded-lg border bg-background/30 p-3 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-medium">{job.contentType.toUpperCase()} • {job.account?.accountName || 'Account'}</p>
                      <Badge tone={statusTone(job.status)}>{job.status}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">{formatDateTime(job.createdAt)}{job.scheduledAt ? ` • scheduled ${formatDateTime(job.scheduledAt)}` : ''}</p>
                    {job.caption && <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{job.caption}</p>}
                  </div>
                  <div className="flex gap-2 flex-wrap justify-end">
                    {job.contentType !== 'story' && job.items?.some((i:any)=>i.status==='Failed') && (
                      <Button size="sm" variant="outline" disabled={!!busy} onClick={()=>retry(job.id)}>{busy===`retry:${job.id}`?'Retrying...':'Retry failed'}</Button>
                    )}
                    {job.status !== 'Uploading' && job.status !== 'Published' && job.status !== 'Cancelled' && (
                      <Button size="sm" variant="ghost" disabled={!!busy} onClick={()=>cancel(job.id)}>Cancel</Button>
                    )}
                    {job.contentType === 'story' && job.status === 'Requires Manual Action' && (
                      <Button size="sm" variant="outline" disabled={!!busy} onClick={()=>markManual(job.id)}>Mark manual complete</Button>
                    )}
                  </div>
                </div>
                <div className="space-y-2">
                  {job.items?.map((item: any) => (
                    <div key={item.id} className="rounded-md border bg-background/40 p-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium truncate">{item.page?.pageName || item.pageId}</span>
                        <Badge tone={statusTone(item.status)}>{item.status}</Badge>
                      </div>
                      {item.errorMessage && <p className="text-[11px] text-red-300 mt-1">{item.errorMessage}</p>}
                      {item.postUrl && <a className="text-[11px] text-primary inline-flex items-center gap-1 mt-1 hover:underline" href={item.postUrl} target="_blank" rel="noreferrer">Open published content <ExternalLink className="h-3 w-3" /></a>}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
