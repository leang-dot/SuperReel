import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { api } from '@/lib/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { statusLabel, statusTone } from '@/lib/utils'
import type { NoticeTone } from '@/components/ui/notice'

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** One honest sentence about a job: never green when a Page failed. */
export function describeResult(job: any): { tone: NoticeTone; text: string } {
  const items: any[] = job?.items || []
  const of = (status: string) => items.filter((i) => i.status === status)
  const published = of('Published').length
  const failed = of('Failed')
  const unsure = of('Needs Verification').length
  const parts = [`${published} of ${count(items.length, 'Page')} published`]
  if (failed.length) parts.push(`${failed.length} failed`)
  if (unsure) parts.push(`${unsure} to check on Facebook`)
  const reason = failed[0]?.errorMessage ? ` ${failed[0].page?.pageName || 'Page'}: ${failed[0].errorMessage}` : ''
  return {
    tone: failed.length ? (published ? 'warning' : 'danger') : unsure ? 'warning' : 'success',
    text: `Publishing finished. ${parts.join(', ')}.${reason}`
  }
}

/** Per-Page results, with the question only a person can answer: is the post really there? */
export function PublishItems({ jobId, items, onChanged, onError }: {
  jobId: string
  items: any[]
  onChanged: (job: any) => void
  onError: (message: string) => void
}) {
  const [busy, setBusy] = useState<string | null>(null)

  async function resolve(item: any, published: boolean) {
    setBusy(item.id)
    try {
      onChanged(await api.resolvePublishItem(jobId, item.id, published))
    } catch (e: any) {
      onError(e.message || 'Could not save your answer.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <ul className="divide-y rounded-md border">
      {items.map((item) => (
        <li key={item.id} className="px-3 py-2" data-testid="publish-item">
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-xs font-medium">{item.page?.pageName || item.pageId || 'Page'}</span>
            <Badge tone={statusTone(item.status)}>{statusLabel(item.status)}</Badge>
          </div>
          {item.errorMessage && (
            <p className={`mt-1 break-words text-xs ${item.status === 'Failed' ? 'text-danger-text' : 'text-muted-foreground'}`}>{item.errorMessage}</p>
          )}
          {item.postUrl && (
            <a className="mt-1 inline-flex items-center gap-1 text-xs text-info-text hover:underline" href={item.postUrl} target="_blank" rel="noreferrer">
              Open on Facebook <ExternalLink className="h-3 w-3" aria-hidden />
            </a>
          )}
          {item.status === 'Needs Verification' && (
            <div className="mt-2">
              <p className="text-xs text-foreground">Look at the Page. Is this post there?</p>
              <div className="mt-1.5 flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={busy === item.id} onClick={() => resolve(item, true)}>Yes, it is on the Page</Button>
                <Button size="sm" variant="outline" disabled={busy === item.id} onClick={() => resolve(item, false)}>No, it is not there</Button>
              </div>
            </div>
          )}
        </li>
      ))}
    </ul>
  )
}
