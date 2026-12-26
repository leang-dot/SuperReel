import { addZonedDays } from './dateTime'

type Recurring = {
  scheduleType: string
  recurrence?: string | null
  intervalMinutes?: number | null
  timezone: string
  startAt?: Date | null
}

type Limits = { endAt?: Date | null; maxExecutions?: number | null; executedCount: number }

export function canRunAgain(task: Limits, when: Date): boolean {
  if (task.endAt && when.getTime() > task.endAt.getTime()) return false
  return !(task.maxExecutions && task.executedCount >= task.maxExecutions)
}

/** Counted from the start time, so runs do not drift later every day. Missed runs are skipped. */
export function nextRunAfter(task: Recurring, from: Date): Date | null {
  if (task.scheduleType !== 'recurring') return null
  const start = task.startAt || from
  if (start > from) return start
  const elapsed = from.getTime() - start.getTime()
  if (task.recurrence === 'custom') {
    const step = Math.max(1, task.intervalMinutes || 60) * 60_000
    return new Date(start.getTime() + (Math.floor(elapsed / step) + 1) * step)
  }
  const days = task.recurrence === 'weekly' ? 7 : 1
  // One step early, because daylight saving can make a day shorter than 24 hours.
  let count = Math.max(1, Math.floor(elapsed / (days * 86_400_000)))
  let next = addZonedDays(start, count * days, task.timezone)
  while (next <= from) next = addZonedDays(start, ++count * days, task.timezone)
  return next
}

/** What a task looks like once its current run is over. */
export function afterRun(task: Recurring & Limits, now: Date): { status: string; enabled: boolean; nextRunAt: Date | null } {
  const next = nextRunAfter(task, now)
  if (next && canRunAgain(task, next)) return { status: 'active', enabled: true, nextRunAt: next }
  return { status: 'completed', enabled: false, nextRunAt: null }
}
