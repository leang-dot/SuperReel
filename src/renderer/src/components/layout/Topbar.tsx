import { Bell, Moon, Sun, Search, RefreshCw, ShieldCheck } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTheme } from '@/components/theme-provider'
import { Badge } from '@/components/ui/badge'

const titles: Record<string, { title: string; subtitle: string }> = {
  '/': { title: 'Dashboard', subtitle: 'Overview of accounts, pages, media, and publishing activity.' },
  '/accounts': { title: 'Accounts', subtitle: 'Connect and manage authorized Facebook accounts.' },
  '/pages': { title: 'Facebook Pages', subtitle: 'View and manage Pages across connected accounts.' },
  '/browser': { title: 'Browser Manager', subtitle: 'Control browser sessions and tabs for manual workflows.' },
  '/media': { title: 'Media Library', subtitle: 'Organize videos and images for publishing.' },
  '/reels': { title: 'Reels Manager', subtitle: 'Create, schedule, and publish Reels to authorized Pages.' },
  '/posts': { title: 'Post Manager', subtitle: 'Publish picture posts to one or more Pages.' },
  '/stories': { title: 'Story Manager', subtitle: 'Manage supported Story publishing workflows.' },
  '/scheduler': { title: 'Scheduler', subtitle: 'Plan and monitor scheduled publishing tasks.' },
  '/history': { title: 'Publishing History', subtitle: 'Track publishing outcomes and errors.' },
  '/analytics': { title: 'Analytics', subtitle: 'Local publishing analytics and official Meta Page Insights.' },
  '/automation': { title: 'Automation', subtitle: 'Monitor queues, tasks, and automation controls.' },
  '/settings': { title: 'Settings', subtitle: 'Configure app behavior, integrations, and security.' }
}

export function Topbar({ onRefresh, refreshing }: { onRefresh?: () => void; refreshing?: boolean }) {
  const { theme, toggleTheme } = useTheme()
  const location = useLocation()
  const navigate = useNavigate()
  const meta = titles[location.pathname] || { title: 'SuperReel', subtitle: '' }

  return (
    <header className="h-16 border-b bg-background/70 backdrop-blur-sm px-4 md:px-6 flex items-center justify-between gap-4">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <h1 className="text-lg font-semibold tracking-tight truncate">{meta.title}</h1>
          <Badge tone="muted" className="hidden md:inline-flex">
            <ShieldCheck className="h-3 w-3 mr-1" /> Authorized use only
          </Badge>
        </div>
        <p className="text-xs text-muted-foreground truncate hidden sm:block">{meta.subtitle}</p>
      </div>
      <div className="flex items-center gap-2">
        <div className="hidden md:flex items-center relative">
          <Search className="h-4 w-4 text-muted-foreground absolute left-3" />
          <Input className="pl-9 w-64 bg-card/50" placeholder="Search (unsupported in this release)" readOnly aria-label="Global search unavailable in this release" title="Global search is not supported in this release; use filters on each page." />
        </div>
        <Button variant="outline" size="icon" onClick={onRefresh} title="Refresh">
          <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
        </Button>
        <Button variant="outline" size="icon" title="Automation notifications" data-testid="topbar-notifications" onClick={() => navigate('/automation', { state: { notifications: true } })}>
          <Bell className="h-4 w-4" />
        </Button>
        <Button variant="outline" size="icon" onClick={toggleTheme} title="Toggle theme">
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </Button>
        <div className="ml-1 h-9 w-9 rounded-full bg-primary/15 border border-primary/20 flex items-center justify-center text-xs font-semibold text-primary">
          SR
        </div>
      </div>
    </header>
  )
}
