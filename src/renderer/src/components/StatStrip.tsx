import { cn, formatNumber } from '@/lib/utils'
import { Card } from '@/components/ui/card'

export type Stat = { label: string; value?: number | null; note?: string; alert?: 'warning' | 'danger' }

/** Related numbers in one panel. A number is only coloured when it is a problem. */
export function StatStrip({ stats, className }: { stats: Stat[]; className?: string }) {
  return (
    <Card className={cn('grid grid-cols-2 sm:grid-cols-4 sm:divide-x', className)}>
      {stats.map((s) => (
        <div key={s.label} className="px-5 py-4">
          <p className="text-sm text-muted-foreground">{s.label}</p>
          <p className={cn('mt-1 text-2xl font-semibold tabular-nums', s.value && s.alert === 'danger' && 'text-danger-text', s.value && s.alert === 'warning' && 'text-warning-text')}>
            {s.value === undefined || s.value === null ? '–' : formatNumber(s.value)}
          </p>
          {s.note && <p className="mt-0.5 text-xs text-muted-foreground">{s.note}</p>}
        </div>
      ))}
    </Card>
  )
}
