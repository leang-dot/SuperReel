import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react'
import { cn } from '@/lib/utils'

export type NoticeTone = 'success' | 'warning' | 'danger' | 'info'

const tones = {
  success: { box: 'border-emerald-500/30 bg-emerald-500/10', text: 'text-success-text', icon: CheckCircle2 },
  warning: { box: 'border-amber-500/30 bg-amber-500/10', text: 'text-warning-text', icon: AlertTriangle },
  danger: { box: 'border-red-500/30 bg-red-500/10', text: 'text-danger-text', icon: XCircle },
  info: { box: 'border-primary/30 bg-primary/5', text: 'text-info-text', icon: Info }
}

/** One message style for the whole app. Problems interrupt a screen reader; the rest wait their turn. */
export function Notice({ tone = 'info', children, onDismiss, className, ...rest }: {
  tone?: NoticeTone
  children: React.ReactNode
  onDismiss?: () => void
  className?: string
} & Omit<React.HTMLAttributes<HTMLDivElement>, 'children'>) {
  const t = tones[tone]
  const Icon = t.icon
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={cn('flex items-start gap-2.5 rounded-lg border px-4 py-3 text-sm', t.box, className)} {...rest}>
      <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', t.text)} aria-hidden />
      <div className="min-w-0 flex-1 break-words text-foreground">{children}</div>
      {onDismiss && (
        <button type="button" onClick={onDismiss} aria-label="Dismiss message" className="-m-1 rounded p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  )
}
