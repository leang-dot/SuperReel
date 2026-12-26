import { Outlet, useLocation } from 'react-router-dom'
import { useCallback, useEffect, useState } from 'react'
import { Sidebar } from './Sidebar'
import { Topbar } from './Topbar'
import { UpdateBar } from './UpdateBar'

export type LayoutContext = {
  refreshKey: number
  refresh: () => void
  setRefreshing: (v: boolean) => void
}

export function AppLayout() {
  const [refreshKey, setRefreshKey] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const location = useLocation()

  const refresh = useCallback(() => {
    setRefreshKey((k) => k + 1)
  }, [])

  // auto-clear refreshing indicator
  useEffect(() => {
    if (!refreshing) return
    const t = setTimeout(() => setRefreshing(false), 600)
    return () => clearTimeout(t)
  }, [refreshing, refreshKey])

  // scroll to top on route change
  useEffect(() => {
    document.getElementById('main-scroll')?.scrollTo({ top: 0 })
  }, [location.pathname])

  return (
    <div id="app-shell" className="h-full flex bg-background text-foreground">
      <Sidebar />
      <div id="app-column" className="flex-1 min-w-0 flex flex-col">
        <Topbar onRefresh={refresh} refreshing={refreshing} />
        <UpdateBar />
        <main id="main-scroll" className="flex-1 min-h-0 overflow-auto p-4 md:p-6">
          <div className="mx-auto max-w-[1600px] space-y-6">
            <Outlet context={{ refreshKey, refresh, setRefreshing } satisfies LayoutContext} />
          </div>
        </main>
      </div>
    </div>
  )
}
