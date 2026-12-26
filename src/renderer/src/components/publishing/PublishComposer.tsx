import { useEffect, useMemo, useRef, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import { Check, Clock3, FileVideo2, Loader2, Send } from 'lucide-react'
import { api } from '@/lib/api'
import type { LayoutContext } from '@/components/layout/AppLayout'
import { Avatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Notice, type NoticeTone } from '@/components/ui/notice'
import { Select, Textarea } from '@/components/ui/field'
import { EmptyState } from '@/components/EmptyState'
import { PageHeader } from '@/components/PageHeader'
import { PublishItems, describeResult } from './PublishItems'
import { useLatest } from '@/hooks/useLatest'
import { formatBytes, formatDateTime, pageNames, statusLabel, statusTone } from '@/lib/utils'

type Props = { contentType: 'reel' | 'picture' | 'story' }
type Message = { tone: NoticeTone; text: string }

const COPY = {
  reel: { title: 'Reels Manager', subtitle: 'Publish Reels to authorized Facebook Pages with real Meta Graph API calls.', noun: 'Reel' },
  picture: { title: 'Post Manager', subtitle: 'Publish single or multi-image posts to authorized Facebook Pages.', noun: 'picture post' },
  story: { title: 'Story Manager', subtitle: 'Prepare Story content. Facebook Page Stories are not published via the Graph API in this app; manual completion is tracked honestly.', noun: 'Story' }
}

export function PublishComposer({ contentType }: Props) {
  const { refreshKey, setRefreshing } = useOutletContext<LayoutContext>()
  const latest = useLatest()
  const [accounts, setAccounts] = useState<any[]>([])
  const [pages, setPages] = useState<any[]>([])
  const [media, setMedia] = useState<any[]>([])
  const [jobs, setJobs] = useState<any[]>([])
  const [capabilities, setCapabilities] = useState<any>(null)
  const [accountId, setAccountId] = useState('')
  const [sharedPageIds, setSharedPageIds] = useState<string[]>([])
  const [selectedPageIds, setSelectedPageIds] = useState<string[]>([])
  const [selectedMediaIds, setSelectedMediaIds] = useState<string[]>([])
  const [caption, setCaption] = useState('')
  const [hashtags, setHashtags] = useState('')
  const [draftId, setDraftId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [result, setResult] = useState<Message | null>(null)
  const [jobMessage, setJobMessage] = useState<Message | null>(null)
  const [confirmChecked, setConfirmChecked] = useState(false)
  const started = useRef(false)
  const formRef = useRef<HTMLDivElement>(null)

  async function load() {
    const isLatest = latest()
    setLoading(true)
    setRefreshing(true)
    try {
      const [a, p, m, c, j, shared] = await Promise.all([
        api.accounts(),
        api.pages(),
        api.mediaFiles({ type: contentType === 'reel' ? 'video' : contentType === 'picture' ? 'image' : undefined }),
        api.publishCapabilities(),
        api.publishJobs({ contentType }),
        api.selectedPages().catch(() => [] as string[])
      ])
      if (!isLatest()) return
      setAccounts(a)
      setPages(p)
      setMedia(m)
      setCapabilities(c)
      setJobs(j)
      setSharedPageIds(shared)
      setLoadError(null)
      // Deleted media must not stay silently selected.
      setSelectedMediaIds((ids) => ids.filter((id) => m.some((x) => x.id === id)))
      if (!started.current) {
        started.current = true
        const chosen = p.filter((x) => shared.includes(x.id))
        const first = chosen[0]?.accountId || a.find((x) => x.connectionStatus === 'connected')?.id || a[0]?.id || ''
        setAccountId(first)
        setSelectedPageIds(chosen.filter((x) => x.accountId === first).map((x) => x.id))
      }
    } catch (e: any) {
      if (isLatest()) setLoadError(e.message || 'Failed to load publishing data')
    } finally {
      if (isLatest()) { setLoading(false); setRefreshing(false) }
    }
  }

  useEffect(() => { void load() }, [contentType, refreshKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // Facebook finishes Reels a little later, so keep unfinished jobs up to date.
  const unfinished = jobs.some((j) => ['Uploading', 'Needs Verification'].includes(j.status))
  useEffect(() => {
    if (!unfinished) return
    const timer = setInterval(() => { api.publishJobs({ contentType }).then(setJobs).catch(() => {}) }, 15_000)
    return () => clearInterval(timer)
  }, [unfinished, contentType])

  const accountPages = useMemo(() => pages.filter((p) => p.accountId === accountId), [pages, accountId])
  const selectedPages = useMemo(() => accountPages.filter((p) => selectedPageIds.includes(p.id)), [accountPages, selectedPageIds])
  const selectedMedia = useMemo(() => media.filter((m) => selectedMediaIds.includes(m.id)), [media, selectedMediaIds])
  const cap = capabilities?.[contentType === 'reel' ? 'reels' : contentType === 'picture' ? 'pictures' : 'stories']
  const storyManual = contentType === 'story' && cap && cap.supported === false
  const { title, subtitle, noun } = COPY[contentType]

  function chooseAccount(id: string) {
    setAccountId(id)
    setSelectedPageIds(pages.filter((p) => p.accountId === id && sharedPageIds.includes(p.id)).map((p) => p.id))
    setConfirmChecked(false)
  }
  function togglePage(id: string) {
    setSelectedPageIds((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id])
    setConfirmChecked(false)
  }
  function toggleMedia(id: string) {
    setSelectedMediaIds((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : contentType === 'picture' ? [...prev, id].slice(0, 10) : [id])
    setConfirmChecked(false)
  }

  const validation = useMemo(() => {
    if (!accountId) return 'Select a connected account.'
    if (selectedPages.length === 0) return 'Select at least one Page.'
    if (contentType === 'reel' && selectedMedia.length !== 1) return 'Select one video.'
    if (contentType === 'picture' && selectedMedia.length < 1) return 'Select at least one image.'
    if (contentType === 'story' && selectedMedia.length !== 1) return 'Select one image or video for the Story workflow.'
    return null
  }, [accountId, selectedPages, selectedMedia, contentType])

  const putJob = (job: any) => setJobs((prev) => prev.some((j) => j.id === job.id) ? prev.map((j) => j.id === job.id ? job : j) : [job, ...prev])

  function resetForm() {
    setDraftId(null)
    setSelectedMediaIds([])
    setCaption('')
    setHashtags('')
    setConfirmChecked(false)
  }

  const content = () => ({ accountId, pageIds: selectedPages.map((p) => p.id), contentType, mediaIds: selectedMediaIds, caption, hashtags })

  async function saveDraft() {
    setBusy('draft')
    setResult(null)
    try {
      const job = draftId
        ? await api.updateSchedule(draftId, { ...content(), mode: 'draft' })
        : await api.createPublishJob({ ...content(), mode: 'draft' })
      putJob(job)
      resetForm()
      setResult({ tone: 'success', text: 'Draft saved. You can edit or publish it from Recent jobs or the Scheduler.' })
    } catch (e: any) {
      setResult({ tone: 'danger', text: e.message || 'Could not save the draft.' })
    } finally {
      setBusy(null)
    }
  }

  async function publishNow() {
    setBusy('publish')
    setResult(null)
    let jobId = draftId
    try {
      const job = draftId && !storyManual
        ? await api.updateSchedule(draftId, { ...content(), mode: 'draft' })
        : await api.createPublishJob({ ...content(), mode: 'ready' })
      jobId = job.id
      putJob(job)
      if (storyManual) {
        if (draftId) putJob(await api.cancelPublishJob(draftId))
        resetForm()
        setResult({ tone: 'info', text: 'Story workflow saved as "Requires Manual Action". SuperReel did not publish it.' })
        return
      }
      const done = await api.publishJobNow(job.id, true)
      putJob(done)
      setResult(describeResult(done))
      resetForm()
    } catch (e: any) {
      setResult({ tone: 'danger', text: e.message || 'Publishing failed.' })
      if (jobId) api.publishJob(jobId).then(putJob).catch(() => {})
    } finally {
      setConfirmChecked(false)
      setBusy(null)
    }
  }

  async function jobAction(key: string, job: any, run: () => Promise<any>, message: (done: any) => Message) {
    setBusy(`${key}:${job.id}`)
    setJobMessage(null)
    try {
      const done = await run()
      putJob(done)
      setJobMessage(message(done))
    } catch (e: any) {
      setJobMessage({ tone: 'danger', text: e.message || 'That did not work.' })
      api.publishJob(job.id).then(putJob).catch(() => {})
    } finally {
      setBusy(null)
    }
  }

  function retry(job: any) {
    const failed = job.items.filter((i: any) => i.status === 'Failed')
    if (!window.confirm(`Publish again to ${pageNames(failed)}? Pages that already have the post are skipped.`)) return
    void jobAction('retry', job, () => api.retryPublishJob(job.id, true), describeResult)
  }

  function publishDraft(job: any) {
    if (!window.confirm(`Publish this ${noun} now to ${pageNames(job.items)}?`)) return
    void jobAction('publish', job, () => api.publishJobNow(job.id, true), describeResult)
  }

  function cancel(job: any) {
    if (!window.confirm(`Cancel this ${noun} for ${pageNames(job.items)}? Pages that already have the post keep it.`)) return
    void jobAction('cancel', job, () => api.cancelPublishJob(job.id), () => ({ tone: 'info', text: 'Job cancelled.' }))
    if (draftId === job.id) resetForm()
  }

  function markManual(job: any) {
    void jobAction('manual', job,
      () => api.markStoryManualComplete(job.id, 'Marked manually completed by user after publishing in Facebook/Meta tools.'),
      () => ({ tone: 'success', text: 'Story marked as manually completed. No Meta API publish was claimed.' }))
  }

  function editDraft(job: any) {
    setDraftId(job.id)
    setAccountId(job.accountId)
    setSelectedPageIds((job.items || []).map((i: any) => i.pageId))
    setSelectedMediaIds((job.media || []).map((m: any) => m.mediaId || m.media?.id))
    setCaption(job.caption || '')
    setHashtags(job.hashtags || '')
    setConfirmChecked(false)
    setResult(null)
    formRef.current?.scrollIntoView({ block: 'start' })
  }

  const blocked = validation || (!confirmChecked ? 'Tick the confirmation box to publish.' : null)

  return (
    <div className="space-y-6">
      <PageHeader title={title} subtitle={subtitle} />
      {loadError && <Notice tone="danger">{loadError}</Notice>}

      {cap && (
        <Notice tone={cap.supported ? 'success' : 'warning'}>
          <p className="font-medium">{cap.supported ? 'Official Meta API supported' : 'Manual workflow required'}</p>
          <p className="mt-0.5 text-muted-foreground">{cap.reason || cap.notes?.[0]}</p>
        </Notice>
      )}

      <div ref={formRef} className="grid scroll-mt-4 items-start gap-6 xl:grid-cols-[1.1fr_0.9fr]">
        <Card>
          <CardHeader>
            <CardTitle>1. Select account and Pages</CardTitle>
            <CardDescription>Only Pages belonging to the selected connected account can be published to.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <label className="block text-sm">
              <span className="text-muted-foreground">Account</span>
              <Select className="mt-1" value={accountId} onChange={(e) => chooseAccount(e.target.value)}>
                <option value="">Select account...</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.accountName} ({a.connectionStatus})</option>)}
              </Select>
            </label>
            <div className="max-h-64 space-y-2 overflow-auto p-0.5 pr-1">
              {!loading && accountPages.length === 0 && <p className="text-sm text-muted-foreground">No Pages for this account. Sync Pages in Accounts/Pages first.</p>}
              {accountPages.map((p) => {
                const checked = selectedPageIds.includes(p.id)
                return (
                  <label key={p.id} className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 ${checked ? 'border-primary/50 bg-primary/5' : 'hover:bg-accent/40'}`}>
                    <input type="checkbox" checked={checked} onChange={() => togglePage(p.id)} />
                    <Avatar src={p.profilePictureUrl} name={p.pageName} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{p.pageName}</div>
                      <div className="truncate text-[11px] text-muted-foreground">{p.pageId}</div>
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
            <CardDescription>{contentType === 'picture' ? 'Choose 1 to 10 images. Several images become one post.' : contentType === 'reel' ? 'Choose one video for the Reel.' : 'Choose one image or video for the manual Story workflow.'}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid max-h-[390px] gap-3 overflow-auto p-0.5 pr-1 sm:grid-cols-2">
              {!loading && media.length === 0 && <p className="text-sm text-muted-foreground">No compatible media found. Import media in Media Library.</p>}
              {media.map((m) => {
                const checked = selectedMediaIds.includes(m.id)
                return (
                  <button key={m.id} type="button" aria-pressed={checked} onClick={() => toggleMedia(m.id)} className={`rounded-lg border p-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${checked ? 'border-primary bg-primary/5' : 'hover:bg-accent/40'}`}>
                    <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-md bg-muted">
                      {m.mediaType === 'image'
                        ? <img src={api.mediaFileContentUrl(m.id)} alt="" loading="lazy" className="h-full w-full object-cover" />
                        : <div className="flex flex-col items-center gap-2 text-muted-foreground"><FileVideo2 className="h-7 w-7" /><span className="text-[11px]">Video</span></div>}
                      {checked && <span className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-primary text-primary-foreground"><Check className="h-4 w-4" /></span>}
                    </div>
                    <div className="mt-2 truncate text-xs font-medium">{m.filename}</div>
                    <div className="text-[11px] text-muted-foreground">{m.mediaType} · {formatBytes(m.fileSize)}</div>
                  </button>
                )
              })}
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[1.1fr_0.9fr]">
        <Card>
          <CardHeader>
            <CardTitle>3. {draftId ? 'Edit draft and publish' : 'Caption and preview'}</CardTitle>
            <CardDescription>Review everything before publishing. Nothing is sent to Meta until you confirm.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <label className="block text-sm">
              <span className="text-muted-foreground">Caption / message</span>
              <Textarea className="mt-1 min-h-[110px]" value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="Write a caption..." />
            </label>
            <label className="block text-sm">
              <span className="text-muted-foreground">Hashtags (optional)</span>
              <Input className="mt-1" value={hashtags} onChange={(e) => setHashtags(e.target.value)} placeholder="#superreel #facebook" />
            </label>

            <div className="space-y-3 border-t pt-4">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-medium">Publishing preview</p>
                <Badge tone={storyManual ? 'warning' : 'muted'}>{storyManual ? 'Manual action' : 'Will call Meta API'}</Badge>
              </div>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                <dt className="text-muted-foreground">Account</dt><dd>{accounts.find((a) => a.id === accountId)?.accountName || '—'}</dd>
                <dt className="text-muted-foreground">Pages</dt><dd>{selectedPages.map((p) => p.pageName).join(', ') || '—'}</dd>
                <dt className="text-muted-foreground">Media</dt><dd className="break-all">{selectedMedia.map((m) => m.filename).join(', ') || '—'}</dd>
              </dl>
              {selectedMedia[0]?.mediaType === 'image' && <img src={api.mediaFileContentUrl(selectedMedia[0].id)} alt="Preview" className="max-h-56 rounded-md border bg-muted object-contain" />}
              {selectedMedia[0]?.mediaType === 'video' && <video src={api.mediaFileContentUrl(selectedMedia[0].id)} controls className="max-h-56 rounded-md border bg-muted" />}
            </div>

            <label className="flex cursor-pointer items-start gap-3 rounded-lg border p-3">
              <input type="checkbox" className="mt-0.5" checked={confirmChecked} onChange={(e) => setConfirmChecked(e.target.checked)} />
              <span className="text-sm">
                I confirm I want to {storyManual ? 'create this manual Story workflow' : `publish this ${noun} to ${selectedPages.length ? selectedPages.map((p) => p.pageName).join(', ') : 'the selected Pages'}`}.
                <span className="text-muted-foreground"> Results are recorded for each Page, and a failure never counts as success.</span>
              </span>
            </label>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={publishNow} disabled={!!busy || !!blocked} data-testid="publish-now">
                  {busy === 'publish' ? <Loader2 className="h-4 w-4 animate-spin" /> : storyManual ? <Clock3 className="h-4 w-4" /> : <Send className="h-4 w-4" />}
                  {busy === 'publish' ? (storyManual ? 'Saving...' : 'Publishing...') : storyManual ? 'Create manual workflow' : 'Publish now'}
                </Button>
                <Button variant="outline" onClick={saveDraft} disabled={!!busy || !!validation}>{busy === 'draft' && <Loader2 className="h-4 w-4 animate-spin" />}Save draft</Button>
                {draftId && <Button variant="ghost" onClick={resetForm} disabled={!!busy}>Stop editing</Button>}
              </div>
              {blocked && !busy && !result && <p className="text-xs text-warning-text">{blocked}</p>}
              {busy === 'publish' && !storyManual && <p role="status" className="text-xs text-muted-foreground">Sending to Facebook. A large video can take several minutes. Keep SuperReel open.</p>}
              {result && <Notice tone={result.tone} data-testid="publish-result" onDismiss={() => setResult(null)}>{result.text}</Notice>}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Recent jobs</CardTitle>
            <CardDescription>The result for each Page, with retry when one fails.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {jobMessage && <Notice tone={jobMessage.tone} onDismiss={() => setJobMessage(null)}>{jobMessage.text}</Notice>}
            {!loading && jobs.length === 0 && <EmptyState title="No publishing jobs yet" description="Create a draft or publish to see job status here." />}
            <div className="max-h-[620px] space-y-5 overflow-auto pr-1">
              {jobs.map((job) => {
                const automated = job.createdBy === 'automation'
                return (
                  <article key={job.id} data-testid="publish-job" className="space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-medium">{job.account?.accountName || 'Account'}</p>
                          <Badge tone={statusTone(job.status)}>{statusLabel(job.status)}</Badge>
                          {automated && <Badge tone="muted">automation</Badge>}
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">{formatDateTime(job.createdAt)}{job.scheduledAt ? ` · scheduled for ${formatDateTime(job.scheduledAt)}` : ''}</p>
                        {job.caption && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{job.caption}</p>}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {job.status === 'Draft' && !automated && (
                          <>
                            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => editDraft(job)}>Edit</Button>
                            {contentType !== 'story' && <Button size="sm" disabled={!!busy} onClick={() => publishDraft(job)}>{busy === `publish:${job.id}` ? 'Publishing...' : 'Publish'}</Button>}
                          </>
                        )}
                        {contentType !== 'story' && job.items?.some((i: any) => i.status === 'Failed') && (
                          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => retry(job)}>{busy === `retry:${job.id}` ? 'Retrying...' : 'Retry failed'}</Button>
                        )}
                        {contentType === 'story' && job.status === 'Requires Manual Action' && (
                          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => markManual(job)}>Mark manual complete</Button>
                        )}
                        {['Draft', 'Ready', 'Scheduled', 'Failed', 'Requires Manual Action'].includes(job.status) && !automated && (
                          <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => cancel(job)}>Cancel</Button>
                        )}
                      </div>
                    </div>
                    {job.items?.length > 0 && (
                      <PublishItems jobId={job.id} items={job.items} onChanged={putJob} onError={(text) => setJobMessage({ tone: 'danger', text })} />
                    )}
                  </article>
                )
              })}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
