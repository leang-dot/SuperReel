import { useEffect, useState } from 'react'
import type { UpdateState } from '@/vite-env'

/** The update status from the app itself. Null in a plain browser. */
export function useUpdate(): UpdateState | null {
  const [state, setState] = useState<UpdateState | null>(null)
  useEffect(() => {
    let live = true
    const stop = window.desktop?.onUpdate?.((next) => setState(next))
    window.desktop?.getUpdateState?.().then((s) => { if (live) setState((now) => now ?? s) }).catch(() => {})
    return () => { live = false; stop?.() }
  }, [])
  return state
}
