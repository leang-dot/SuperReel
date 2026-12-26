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
  Gamepad2,
  Settings,
  Sparkles
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { useUpdate } from '@/hooks/useUpdate'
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
  { to: '/ldplayer', label: 'LDPlayer', icon: Gamepad2 }
]
const settingsItem = { to: '/settings', label: 'Settings', icon: Settings }

function NavItem({ to, label, icon: Icon }: (typeof navItems)[number]) {
  return (
    <NavLink
      to={to}
      end={to === '/'}
      title={label}
      className={({ isActive }) =>
        cn(
          'flex items-center justify-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:justify-start',
          isActive
            ? 'border-primary/20 bg-primary/10 font-medium text-info-text'
            : 'border-transparent text-muted-foreground hover:bg-accent hover:text-foreground'
        )
      }
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden />
      <span className="sr-only lg:not-sr-only lg:truncate">{label}</span>
    </NavLink>
  )
}

export function Sidebar() {
  const version = useUpdate()?.current
  return (
    <aside className="flex w-16 shrink-0 flex-col border-r bg-card lg:w-60">
      <div className="flex h-16 shrink-0 items-center justify-center gap-2.5 border-b px-3 lg:justify-start">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
          <Sparkles className="h-5 w-5" aria-hidden />
        </div>
        <div className="hidden min-w-0 lg:block">
          <div className="font-semibold tracking-tight text-foreground">SuperReel</div>
          <div className="truncate text-[11px] tracking-tight text-muted-foreground">Facebook Manager & Automation</div>
        </div>
      </div>
      <nav aria-label="Main" className="flex min-h-0 flex-1 flex-col">
        <ScrollArea className="min-h-0 flex-1 space-y-0.5 p-3">
          {navItems.map((item) => <NavItem key={item.to} {...item} />)}
        </ScrollArea>
        <div className="border-t p-3">
          <NavItem {...settingsItem} />
          {version && <p className="mt-2 hidden px-3 text-xs text-muted-foreground lg:block" data-testid="app-version">Version {version}</p>}
        </div>
      </nav>
    </aside>
  )
}
