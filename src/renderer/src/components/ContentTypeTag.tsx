import { cn } from '@/lib/utils'

export const contentTypeClass = (type: string) =>
  type === 'reel' ? 'border-fuchsia-500/30 bg-fuchsia-500/10 text-reel-text'
    : type === 'picture' ? 'border-sky-500/30 bg-sky-500/10 text-info-text'
      : 'border-amber-500/30 bg-amber-500/10 text-warning-text'

export function ContentTypeTag({ type, className }: { type: string; className?: string }) {
  return <span className={cn('rounded border px-1.5 py-0.5 text-[11px] font-medium', contentTypeClass(type), className)}>{type}</span>
}
