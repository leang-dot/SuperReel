import { cn } from '@/lib/utils'

type Props = {
  children: React.ReactNode
  tone?: 'default' | 'primary' | 'success' | 'warning' | 'danger' | 'muted'
  className?: string
}

const tones: Record<string, string> = {
  default: 'bg-secondary text-secondary-foreground',
  primary: 'border border-primary/20 bg-primary/10 text-info-text',
  success: 'border border-emerald-500/25 bg-emerald-500/10 text-success-text',
  warning: 'border border-amber-500/30 bg-amber-500/10 text-warning-text',
  danger: 'border border-red-500/25 bg-red-500/10 text-danger-text',
  muted: 'border border-border bg-muted text-muted-foreground'
}

export function Badge({ children, tone = 'default', className }: Props) {
  return (
    <span className={cn('inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium', tones[tone], className)}>
      {children}
    </span>
  )
}
