import { useEffect, useState } from 'react'
import { Bell, Moon, RefreshCw, ShieldCheck, Sun } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { api } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { useTheme } from '@/components/theme-provider'

export const NOTIFICATIONS_CHANGED = 'superreel:notifications-changed'

export function Topbar({ onRefresh, refreshing }: { onRefresh?: () => void; refreshing?: boolean }) {
  const { theme, toggleTheme } = useTheme()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [unread, setUnread] = useState(0)

  useEffect(() => {
    let alive = true
    const check = () => {
      if (document.hidden) return
      api.automationNotifications({ status: 'unread' }).then((n) => { if (alive) setUnread(n.unread) }).catch(() => {})
    }
    check()
    const timer = setInterval(check, 15_000)
    window.addEventListener(NOTIFICATIONS_CHANGED, check)
    return () => { alive = false; clearInterval(timer); window.removeEventListener(NOTIFICATIONS_CHANGED, check) }
  }, [pathname])

  const bellLabel = unread ? `Notifications, ${unread} unread` : 'Notifications'
  const themeLabel = theme === 'dark' ? 'Use light theme' : 'Use dark theme'

  return (
    <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b bg-background px-4 md:px-6">
      <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="truncate">Authorized use only</span>
      </p>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="icon" onClick={onRefresh} title="Refresh this page" aria-label="Refresh this page" data-testid="topbar-refresh">
          <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin motion-reduce:animate-none' : ''}`} />
        </Button>
        <Button variant="outline" size="icon" className="relative" title={bellLabel} aria-label={bellLabel} data-testid="topbar-notifications" onClick={() => navigate('/automation', { state: { notifications: Date.now() } })}>
          <Bell className="h-4 w-4" />
          {unread > 0 && (
            <span data-testid="topbar-unread" className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-[11px] font-semibold tabular-nums text-destructive-foreground">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </Button>
        <Button variant="outline" size="icon" onClick={toggleTheme} title={themeLabel} aria-label={themeLabel}>
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </Button>
      </div>
    </header>
  )
}
