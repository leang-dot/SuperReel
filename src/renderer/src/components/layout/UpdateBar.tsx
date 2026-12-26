import { useState } from 'react'
import { ArrowDownToLine, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useUpdate } from '@/hooks/useUpdate'

const RELEASES = 'https://github.com/leang-dot/SuperReel/releases'

/** Appears on every page only when a newer version exists. */
export function UpdateBar() {
  const update = useUpdate()
  const [hidden, setHidden] = useState<string | null>(null)
  if (!update?.latest) return null
  const { status, latest, current, percent, message } = update
  const working = status === 'downloading' || status === 'installing'
  if (hidden === latest && !working) return null

  return (
    <section aria-label="App update" data-testid="update-bar" className="no-print flex min-h-[57px] shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-primary/30 bg-primary/10 px-4 py-2.5 text-sm md:px-6">
      <ArrowDownToLine className="h-4 w-4 shrink-0 text-info-text" aria-hidden />
      <div className="min-w-0 flex-1" role="status">
        {status === 'downloading' && <span className="font-medium">Downloading SuperReel {latest}</span>}
        {status === 'installing' && <><span className="font-medium">Installing SuperReel {latest}.</span> The app will close and open again. A post being sent will finish first.</>}
        {!working && (message
          ? <><span className="font-medium text-danger-text">{message}</span> You still have {current}.</>
          : <><span className="font-medium">SuperReel {latest} is ready.</span> You have {current}.</>)}
      </div>
      {status === 'downloading' && (
        <div className="flex items-center gap-3">
          <div role="progressbar" aria-label="Download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-2 w-48 overflow-hidden rounded-full bg-primary/20">
            <div className="h-full rounded-full bg-primary transition-[width] duration-200 motion-reduce:transition-none" style={{ width: `${percent}%` }} />
          </div>
          <span className="w-10 text-right tabular-nums">{percent}%</span>
        </div>
      )}
      {!working && (
        <div className="flex items-center gap-2">
          <a href={`${RELEASES}/tag/v${latest}`} target="_blank" rel="noreferrer" className="rounded px-2 py-1 text-info-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">What's new</a>
          <Button size="sm" data-testid="update-now" onClick={() => void window.desktop?.installUpdate()}>{message ? 'Try again' : 'Update now'}</Button>
          <Button size="icon" variant="ghost" className="h-9 w-9" aria-label="Hide until the app opens again" title="Hide until the app opens again" onClick={() => setHidden(latest)}><X className="h-4 w-4" /></Button>
        </div>
      )}
    </section>
  )
}
