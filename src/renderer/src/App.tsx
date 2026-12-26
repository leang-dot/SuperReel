import { lazy, Suspense, useEffect } from 'react'
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AppLayout } from './components/layout/AppLayout'
import { ErrorBoundary } from './components/ErrorBoundary'
import { ThemeProvider } from './components/theme-provider'

const loaders = [
  ['/', () => import('./pages/DashboardPage')],
  ['/accounts', () => import('./pages/AccountsPage')],
  ['/pages', () => import('./pages/PagesPage')],
  ['/browser', () => import('./pages/BrowserManagerPage')],
  ['/media', () => import('./pages/MediaLibraryPage')],
  ['/reels', () => import('./pages/ReelsManagerPage')],
  ['/posts', () => import('./pages/PostManagerPage')],
  ['/stories', () => import('./pages/StoryManagerPage')],
  ['/scheduler', () => import('./pages/SchedulerPage')],
  ['/history', () => import('./pages/HistoryPage')],
  ['/automation', () => import('./pages/AutomationPage')],
  ['/analytics', () => import('./pages/AnalyticsPage')],
  ['/ldplayer', () => import('./pages/LdPlayerPage')],
  ['/settings', () => import('./pages/SettingsPage')]
] as const

// The first page loads alone, so the window opens fast. The rest follow when idle, so the menu feels instant.
const pages = loaders.map(([path, load]) => [path, lazy(load)] as const)
const loadRest = () => { for (const [, load] of loaders) load().catch(() => {}) }

function PageFrame({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation()
  return (
    <ErrorBoundary key={pathname}>
      <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading page...</p>}>{children}</Suspense>
    </ErrorBoundary>
  )
}

export default function App() {
  useEffect(() => {
    const id = window.requestIdleCallback(loadRest, { timeout: 1500 })
    return () => window.cancelIdleCallback(id)
  }, [])

  return (
    <ThemeProvider>
      <HashRouter>
        <Routes>
          <Route element={<AppLayout />}>
            {pages.map(([path, Page]) => <Route key={path} path={path} element={<PageFrame><Page /></PageFrame>} />)}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </HashRouter>
    </ThemeProvider>
  )
}
