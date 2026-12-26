import { NavLink } from 'react-router-dom'
import {
  LayoutDashboard,
  Users,
  Flag,
  Monitor,
  FolderOpen,
  Clapperboard,
  Image as ImageIcon,
  BookImage,
  CalendarClock,
  History,
  Bot,
  BarChart3,
  Settings,
  Sparkles
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { ScrollArea } from '@/components/ui/scroll-area'

const navItems = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/accounts', label: 'Accounts', icon: Users },
  { to: '/pages', label: 'Facebook Pages', icon: Flag },
  { to: '/browser', label: 'Browser Manager', icon: Monitor },
  { to: '/media', label: 'Media Library', icon: FolderOpen },
  { to: '/reels', label: 'Reels Manager', icon: Clapperboard },
  { to: '/posts', label: 'Post Manager', icon: ImageIcon },
  { to: '/stories', label: 'Story Manager', icon: BookImage },
  { to: '/scheduler', label: 'Scheduler', icon: CalendarClock },
  { to: '/history', label: 'Publishing History', icon: History },
  { to: '/analytics', label: 'Analytics', icon: BarChart3 },
  { to: '/automation', label: 'Automation', icon: Bot },
  { to: '/settings', label: 'Settings', icon: Settings }
]

export function Sidebar() {
  return (
    <aside className="hidden lg:flex lg:w-72 lg:flex-col border-r bg-card/60 backdrop-blur-sm">
      <div className="h-16 px-5 flex items-center gap-3 border-b">
        <div className="h-9 w-9 rounded-xl bg-primary/15 text-primary flex items-center justify-center shadow-glow">
          <Sparkles className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <div className="font-semibold tracking-tight text-foreground">SuperReel</div>
          <div className="text-[11px] text-muted-foreground truncate">Facebook Manager & Automation</div>
        </div>
      </div>
      <ScrollArea className="flex-1 p-3">
        <nav className="space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors',
                    isActive
                      ? 'bg-primary/10 text-primary border border-primary/20'
                      : 'text-muted-foreground hover:text-foreground hover:bg-accent'
                  )
                }
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </NavLink>
            )
          })}
        </nav>
      </ScrollArea>
      <div className="p-4 border-t">
        <div className="rounded-lg border bg-background/50 p-3">
          <div className="text-xs font-medium text-foreground">Production release</div>
          <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">
            Accounts, publishing, scheduling, automation, and analytics are active. Meta Insights sync uses official Graph APIs and reports unavailable metrics explicitly. Story auto-publishing is manual-only.
          </p>
        </div>
      </div>
    </aside>
  )
}
