import { useCallback, useEffect, useRef } from 'react'

/** Call it before a request; the returned check says whether a newer request (or leaving the page) replaced it. */
export function useLatest() {
  const current = useRef(0)
  useEffect(() => () => { current.current += 1 }, [])
  return useCallback(() => {
    const mine = ++current.current
    return () => mine === current.current
  }, [])
}
