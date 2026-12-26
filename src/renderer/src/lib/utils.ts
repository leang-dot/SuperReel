import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatNumber(n: number | undefined | null): string {
  if (n === undefined || n === null) return '0'
  return new Intl.NumberFormat().format(n)
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '-'
  const d = typeof value === 'string' ? new Date(value) : value
  if (Number.isNaN(d.getTime())) return '-'
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(d)
}

export function formatBytes(bytes: number | undefined | null): string {
  if (!bytes || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = bytes
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`
}

export type Tone = 'default' | 'success' | 'warning' | 'danger' | 'muted'

const TONES: Record<Exclude<Tone, 'default'>, string[]> = {
  success: ['connected', 'completed', 'published', 'ready', 'running', 'ok', 'active', 'approved', 'open', 'manual completed', 'manual_completed'],
  warning: ['pending', 'processing', 'scheduled', 'waiting_for_user_action', 'loading', 'uploading', 'requires manual action', 'requires_manual_action', 'needs verification', 'pending_approval', 'paused'],
  danger: ['failed', 'error', 'expired', 'disconnected'],
  muted: ['draft', 'cancelled', 'stopped', 'rejected', 'closed']
}

export function statusTone(status: string | undefined | null): Tone {
  const s = (status || '').toLowerCase()
  return (Object.keys(TONES) as Array<keyof typeof TONES>).find((tone) => TONES[tone].includes(s)) || 'muted'
}

const LABELS: Record<string, string> = {
  'needs verification': 'Check on Facebook',
  requires_manual_action: 'Requires manual action',
  pending_approval: 'awaiting approval',
  manual_completed: 'manual completed',
  approval_required: 'Approval needed',
  publish_succeeded: 'Published',
  publish_failed: 'Failed',
  retry_scheduled: 'Will retry',
  task_paused: 'Paused',
  task_stopped: 'Stopped',
  task_started: 'Started'
}

/** What people read. The stored value stays the same. */
export function statusLabel(status: string | undefined | null): string {
  if (!status) return ''
  const text = LABELS[status.toLowerCase()] || status.replace(/_/g, ' ')
  return text[0].toUpperCase() + text.slice(1)
}

export function pageNames(items: any[] | undefined): string {
  return (items || []).map((i) => i.page?.pageName).filter(Boolean).join(', ') || 'No Page'
}
