export const DEFAULT_TIMEZONE = 'Asia/Phnom_Penh'

const COMMON = ['Asia/Phnom_Penh', 'UTC', 'Asia/Bangkok', 'Asia/Ho_Chi_Minh', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney', 'Europe/London', 'Europe/Paris', 'America/New_York', 'America/Los_Angeles']

export function timezoneOptions(current?: string | null): string[] {
  return current && !COMMON.includes(current) ? [current, ...COMMON] : COMMON
}

function wallClock(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  }).formatToParts(at)
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`
}

/** The value for a datetime-local input, as the clock reads in the post's own timezone. */
export function toZonedInput(value: string | Date | null | undefined, timeZone: string): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  try { return wallClock(date, timeZone) } catch { return '' }
}

/** The moment meant by a datetime-local value in timeZone. Matches parseZonedTime in the main process. */
export function fromZonedInput(value: string, timeZone: string): Date | null {
  const wall = Date.parse(`${value}Z`)
  if (Number.isNaN(wall)) return null
  try {
    const offset = (at: number) => Date.parse(`${wallClock(new Date(at), timeZone)}Z`) - Math.floor(at / 60_000) * 60_000
    return new Date(wall - offset(wall - offset(wall)))
  } catch { return null }
}

export function formatInZone(value: string | Date, timeZone: string): string {
  return new Intl.DateTimeFormat(undefined, { timeZone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value))
}

/** Plain words for when this will run, or null when there is no valid time yet. */
export function describeZonedInput(value: string, timeZone: string): { text: string; past: boolean } | null {
  const at = value ? fromZonedInput(value, timeZone) : null
  if (!at) return null
  const there = formatInZone(at, timeZone)
  const here = formatInZone(at, Intl.DateTimeFormat().resolvedOptions().timeZone)
  return { text: there === here ? `${there} (${timeZone})` : `${there} (${timeZone}), which is ${here} on this PC`, past: at.getTime() < Date.now() }
}
