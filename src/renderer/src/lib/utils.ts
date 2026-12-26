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

export function statusTone(status: string | undefined | null): 'default' | 'success' | 'warning' | 'danger' | 'muted' {
  const s = (status || '').toLowerCase()
  if (['connected', 'completed', 'published', 'ready', 'running', 'ok'].includes(s)) return 'success'
  if (['pending', 'processing', 'scheduled', 'waiting_for_user_action', 'loading', 'uploading', 'requires manual action', 'manual completed', 'manual_completed'].includes(s)) return 'warning'
  if (['failed', 'error', 'expired', 'disconnected', 'cancelled'].includes(s)) return 'danger'
  if (['draft'].includes(s)) return 'muted'
  return 'muted'
}
