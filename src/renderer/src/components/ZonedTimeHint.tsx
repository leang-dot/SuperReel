import { describeZonedInput } from '@/lib/zonedTime'

export function ZonedTimeHint({ value, timezone, verb = 'Publishes' }: { value: string; timezone: string; verb?: string }) {
  const when = describeZonedInput(value, timezone)
  if (!when) return null
  return (
    <p data-testid="final-time" className={`text-xs ${when.past ? 'text-warning-text' : 'text-muted-foreground'}`}>
      {when.past ? `This time has passed: ${when.text}.` : `${verb} ${when.text}.`}
    </p>
  )
}
