const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/
const NAIVE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/

/** A date-only filter ("2026-12-26") means the local calendar day, not UTC midnight. */
export function startOfFilterDay(value: string): Date {
  return new Date(DATE_ONLY.test(value) ? `${value}T00:00:00` : value)
}

export function endOfFilterDay(value: string): Date {
  const date = startOfFilterDay(value)
  date.setHours(23, 59, 59, 999)
  return date
}

function zoneOffsetMs(at: number, timeZone: string): number {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  })
  const p = Object.fromEntries(fmt.formatToParts(new Date(at)).map((x) => [x.type, Number(x.value)]))
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(at / 1000) * 1000
}

/** "2026-12-26T10:00" is a wall-clock time in timeZone; anything else is parsed as a full timestamp. */
export function parseZonedTime(value: string, timeZone: string): Date {
  const naive = value.match(NAIVE_TIME)
  if (!naive) return new Date(value)
  const [, y, mo, d, h, mi, s] = naive
  const wall = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s || '0'))
  // Second pass uses the offset at the real moment, which differs around daylight-saving changes.
  const guess = wall - zoneOffsetMs(wall, timeZone)
  return new Date(wall - zoneOffsetMs(guess, timeZone))
}

/** Same wall-clock time, days later, so a 10:00 task stays at 10:00 across daylight saving. */
export function addZonedDays(date: Date, days: number, timeZone: string): Date {
  const wall = new Date(date.getTime() + zoneOffsetMs(date.getTime(), timeZone) + days * 86_400_000)
  return parseZonedTime(wall.toISOString().slice(0, 19), timeZone)
}
