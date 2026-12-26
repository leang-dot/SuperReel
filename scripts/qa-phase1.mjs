import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const BASE = process.env.SUPERREEL_API || 'http://127.0.0.1:4310'
const results = []

function record(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}

async function api(endpoint, init) {
  const res = await fetch(`${BASE}${endpoint}`, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init
  })
  const body = await res.json().catch(() => ({ ok: false, error: 'Invalid JSON' }))
  if (!res.ok || !body.ok) throw new Error(body.error || `HTTP ${res.status}`)
  return body.data ?? body
}

let tempDir = ''
const prisma = new PrismaClient()

try {
  const health = await api('/api/health')
  record('backend health', health?.service === 'superreel-backend', health?.time)

  const stats = await api('/api/dashboard/stats')
  record('dashboard stats shape', stats?.totals && Array.isArray(stats.recentHistory) && Array.isArray(stats.upcomingPosts))

  const tables = await prisma.$queryRawUnsafe(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
  )
  const tableNames = tables.map((t) => t.name)
  const requiredTables = [
    'FacebookAccount', 'FacebookPage', 'BrowserSession', 'BrowserTab',
    'MediaFolder', 'MediaFile', 'ScheduledPost', 'PublishingHistory',
    'AutomationTask', 'AuditLog', 'AppSetting'
  ]
  const missing = requiredTables.filter((t) => !tableNames.includes(t))
  record('sqlite required tables', missing.length === 0, missing.length ? `missing: ${missing.join(', ')}` : `${tableNames.length} tables`)

  const accountName = `QA Account ${Date.now()}`
  const created = await api('/api/accounts', { method: 'POST', body: JSON.stringify({ accountName }) })
  const listed = await api('/api/accounts')
  record('account create/list', listed.some((a) => a.id === created.id && a.accountName === accountName))
  const persisted = await prisma.facebookAccount.findUnique({ where: { id: created.id } })
  record('account database persistence', persisted?.accountName === accountName)

  await api(`/api/accounts/${created.id}`, { method: 'DELETE' })
  const afterDelete = await api('/api/accounts')
  record('account delete', !afterDelete.some((a) => a.id === created.id))

  const pages = await api('/api/pages')
  const filtered = await api(`/api/pages?accountId=${encodeURIComponent(created.id)}`)
  record('pages endpoints', Array.isArray(pages) && Array.isArray(filtered) && filtered.length === 0)

  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'superreel-phase1-qa-'))
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/D9sAAAAASUVORK5CYII=',
    'base64'
  )
  await fs.writeFile(path.join(tempDir, 'qa-image.png'), png)
  await fs.writeFile(path.join(tempDir, 'qa-video.mp4'), Buffer.from('QA media file - not a playable video'))

  const scan = await api('/api/media/scan', { method: 'POST', body: JSON.stringify({ folderPath: tempDir }) })
  record('media folder scan', scan?.scanned >= 2 && scan?.added >= 2, JSON.stringify(scan))

  const images = await api('/api/media/files?type=image&q=qa-image')
  const videos = await api('/api/media/files?type=video&q=qa-video')
  record('media search/type filters', images.some((f) => f.filename === 'qa-image.png') && videos.some((f) => f.filename === 'qa-video.mp4'))

  const mediaRows = await prisma.mediaFile.findMany({ where: { filePath: { startsWith: tempDir } } })
  record('media database indexing', mediaRows.length >= 2, `${mediaRows.length} rows`)

  const folders = await api('/api/media/folders')
  record('media folders endpoint', Array.isArray(folders) && folders.length >= 6, `${folders.length} folders`)

  const originalSettings = await api('/api/settings')
  const targetTheme = originalSettings.theme === 'dark' ? 'light' : 'dark'
  await api('/api/settings', { method: 'POST', body: JSON.stringify({ key: 'theme', value: targetTheme }) })
  await api('/api/settings', { method: 'POST', body: JSON.stringify({ key: 'timezone', value: 'Asia/Phnom_Penh' }) })
  const updatedSettings = await api('/api/settings')
  record('settings write/read', updatedSettings.theme === targetTheme && updatedSettings.timezone === 'Asia/Phnom_Penh')

  await api('/api/settings', { method: 'POST', body: JSON.stringify({ key: 'theme', value: originalSettings.theme || 'dark' }) })
  await api('/api/settings', { method: 'POST', body: JSON.stringify({ key: 'timezone', value: originalSettings.timezone || 'Asia/Phnom_Penh' }) })

  const schedule = await api('/api/schedule')
  const history = await api('/api/history')
  const tasks = await api('/api/tasks')
  record('schedule/history/tasks endpoints', Array.isArray(schedule) && Array.isArray(history) && Array.isArray(tasks))

  const meta = await api('/api/auth/meta/status')
  record('meta config status endpoint', typeof meta.configured === 'boolean', meta.message)
} catch (err) {
  record('QA run', false, err?.message || String(err))
} finally {
  try {
    if (tempDir) {
      await prisma.mediaFile.deleteMany({ where: { filePath: { startsWith: tempDir } } })
      await prisma.mediaFolder.deleteMany({ where: { path: tempDir } })
      await fs.rm(tempDir, { recursive: true, force: true })
    }
  } catch (err) {
    console.error(`WARN cleanup failed: ${err?.message || err}`)
  }
  await prisma.$disconnect()
}

const failed = results.filter((r) => !r.ok)
console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`)
if (failed.length) process.exit(1)
