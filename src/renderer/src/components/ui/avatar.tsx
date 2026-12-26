import { useEffect, useState } from 'react'
import { cn } from '@/lib/utils'

/** Facebook picture links expire, so fall back to the initial when one stops loading. */
export function Avatar({ src, name, className }: { src?: string | null; name?: string | null; className?: string }) {
  const [broken, setBroken] = useState(false)
  useEffect(() => setBroken(false), [src])
  const shape = cn('h-8 w-8 shrink-0 rounded-full border', className)
  if (src && !broken) {
    return <img src={src} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} className={cn(shape, 'object-cover')} />
  }
  return (
    <div aria-hidden className={cn(shape, 'flex items-center justify-center border-primary/20 bg-primary/10 text-xs font-semibold text-info-text')}>
      {(name || '?').trim().slice(0, 1).toUpperCase()}
    </div>
  )
}
