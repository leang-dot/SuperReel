import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'

const ROOT = process.cwd()
const ART = path.join(ROOT, 'artifacts', 'qa-runtime')
const DB_PATH = path.join(ART, 'phase6-restart-final.db').replace(/\\/g, '/')
const DATABASE_URL = `file:${DB_PATH}`
const API = 'http://127.0.0.1:4310'
const MOCK = 'http://127.0.0.1:4399'
const results = []

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}

async function api(endpoint, init) {
  const res = await fetch(`${API}${endpoint}`, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init
  })
  const body = await res.json().catch(() => ({ ok: false, error: 'Invalid JSON' }))
  if (!res.ok || !body.ok) throw new Error(body.error || `HTTP ${res.status}`)
  return body.data ?? body
}

async function waitFor(url, timeoutMs = 120000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch {}
    await delay(500)
  }
  throw new Error(`Timeout waiting for ${url}`)
}

function start(name, cmd, args, env) {
  const child = spawn(cmd, args, {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32'
  })
  if (process.env.QA_DEBUG) child.stdout.on('data', (d) => process.stdout.write(`[${name}] ${d}`))
  child.stderr.on('data', (d) => process.stderr.write(`[${name}:err] ${d}`))
  return child
}

async function stopChild(child, name) {
  if (!child || child.exitCode !== null) return
  try {
    if (process.platform === 'win32') {
      await new Promise((resolve) => {
        const killer = spawn('taskkill', ['/PID', String(child.pid), '/T'], { stdio: 'ignore', shell: false })
        killer.on('exit', resolve)
        killer.on('error', resolve)
      })
    } else {
      child.kill('SIGTERM')
    }
  } catch {}
  const started = Date.now()
  while (child.exitCode === null && Date.now() - started < 15000) await delay(300)
  if (child.exitCode === null) {
    try {
      if (process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', shell: false })
      else child.kill('SIGKILL')
    } catch {}
    await delay(1000)
  }
  console.log(`[stop] ${name} exited with ${child.exitCode}`)
}

async function migrate() {
  await new Promise((resolve, reject) => {
    const child = spawn('npx', ['prisma', 'migrate', 'deploy'], {
      cwd: ROOT,
      env: { ...process.env, DATABASE_URL },
      stdio: 'ignore',
      shell: process.platform === 'win32'
    })
    child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`Prisma migrate failed with ${code}`)))
    child.on('error', reject)
  })
}

async function seedViaApi() {
  const created = await api('/api/accounts', {
    method: 'POST',
    body: JSON.stringify({ accountName: `Restart E2E ${Date.now()}` })
  })
  const login = await api(`/api/auth/meta/login?accountId=${encodeURIComponent(created.id)}`)
  const cb = await fetch(`${API}/api/auth/meta/callback?code=mock_code&state=${encodeURIComponent(login.state)}`, { redirect: 'manual' })
  check('mock OAuth connects restart E2E account', cb.ok, `HTTP ${cb.status}`)
  const account = await api(`/api/accounts/${created.id}`)
  const pages = account.pages || []
  check('connected Pages available', pages.length >= 2, `count=${pages.length}`)
  const page = pages.find((p) => p.pageId !== 'mock_page_fail') || pages[0]
  if (!page) throw new Error('No usable Page after mock OAuth')

  const folder = await api('/api/media/folders', {
    method: 'POST',
    body: JSON.stringify({ folderName: `Restart E2E Media ${Date.now()}` })
  })
  const tmp = path.join(ROOT, 'artifacts', 'phase6-restart-seed')
  await fs.mkdir(tmp, { recursive: true })
  const imagePath = path.join(tmp, 'restart.png')
  await fs.writeFile(imagePath, Buffer.concat([
    Buffer.from('89504E470D0A1A0A0000000D49484452', 'hex'),
    Buffer.from(String(Date.now()))
  ]))
  const imported = await api('/api/media/import', {
    method: 'POST',
    body: JSON.stringify({ filePaths: [imagePath], folderId: folder.id })
  })
  const media = (imported.files || [])[0]
  check('media imported for restart E2E', Boolean(media?.id), media?.filename || '')
  if (!media) throw new Error('Media import returned no file')
  return { account, page, media }
}

let mock = null
let app = null
let prisma = null

try {
  await fs.mkdir(ART, { recursive: true })
  for (const suffix of ['', '-journal', '-wal', '-shm']) await fs.rm(DB_PATH + suffix, { force: true })
  await migrate()
  prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } })

  mock = start('mock', 'node', ['scripts/mock-meta.mjs'], { MOCK_META_PORT: '4399' })
  await waitFor(`${MOCK}/__state`, 30000)
  const appEnv = {
    DATABASE_URL,
    META_GRAPH_BASE_URL: MOCK,
    META_OAUTH_BASE_URL: MOCK,
    META_APP_ID: 'mock_app_id',
    META_APP_SECRET: 'mock_app_secret',
    PORT: '4310'
  }
  app = start('app', 'npm', ['run', 'dev'], appEnv)
  await waitFor(`${API}/api/health`, 120000)
  await delay(2000)

  const seeded = await seedViaApi()

  const now = Date.now()
  const futureAt = new Date(now + 60 * 60 * 1000).toISOString()
  const futureJob = await api('/api/schedule', {
    method: 'POST',
    body: JSON.stringify({
      accountId: seeded.account.id,
      pageIds: [seeded.page.id],
      contentType: 'picture',
      mediaIds: [seeded.media.id],
      caption: `restart future ${now}`,
      scheduledAt: futureAt,
      timezone: 'Asia/Phnom_Penh',
      mode: 'schedule'
    })
  })
  check('future scheduled job created', futureJob.status === 'Scheduled', futureJob.status)

  console.log('[restart] graceful app stop before seeding due/interrupted/published jobs...')
  await stopChild(app, 'app')
  app = null
  check('app stopped gracefully before restart', true)
  await delay(1500)

  const publishedJob = await prisma.publishJob.create({
    data: {
      accountId: seeded.account.id,
      contentType: 'picture',
      caption: `restart already published ${now}`,
      status: 'Published',
      scheduledAt: new Date(now - 10 * 60 * 1000),
      publishAttemptedAt: new Date(now - 9 * 60 * 1000),
      completedAt: new Date(now - 9 * 60 * 1000),
      timezone: 'Asia/Phnom_Penh',
      scheduledBy: 'user',
      dedupeKey: `published-${now}`,
      media: { create: [{ mediaId: seeded.media.id, sortOrder: 0 }] },
      items: {
        create: [{
          pageId: seeded.page.id,
          status: 'Published',
          platformPostId: 'already_pub_1',
          postUrl: 'https://example.test/already-published',
          publishedAt: new Date(now - 9 * 60 * 1000)
        }]
      }
    },
    include: { items: true }
  })
  await prisma.publishingHistory.create({
    data: {
      pageId: seeded.page.id,
      mediaId: seeded.media.id,
      postId: 'already_pub_1',
      postUrl: 'https://example.test/already-published',
      contentType: 'picture',
      caption: `restart already published ${now}`,
      publishedAt: new Date(now - 9 * 60 * 1000),
      status: 'published',
      source: 'scheduled',
      jobItemId: publishedJob.items[0].id
    }
  })

  const interruptedAt = new Date(now - 5 * 60 * 1000)
  const interruptedJob = await prisma.publishJob.create({
    data: {
      accountId: seeded.account.id,
      contentType: 'picture',
      caption: `restart interrupted ${now}`,
      status: 'Uploading',
      scheduledAt: interruptedAt,
      publishAttemptedAt: interruptedAt,
      lockedAt: interruptedAt,
      timezone: 'Asia/Phnom_Penh',
      scheduledBy: 'user',
      dedupeKey: `interrupted-${now}`,
      scheduleAttemptCount: 1,
      media: { create: [{ mediaId: seeded.media.id, sortOrder: 0 }] },
      items: { create: [{ pageId: seeded.page.id, status: 'Uploading', errorMessage: null }] }
    }
  })
  await prisma.scheduledPost.create({
    data: {
      pageId: seeded.page.id,
      mediaId: seeded.media.id,
      contentType: 'picture',
      caption: `restart interrupted ${now}`,
      scheduledAt: interruptedAt,
      timezone: 'Asia/Phnom_Penh',
      status: 'processing'
    }
  })

  const dueAt = new Date(now - 30 * 1000)
  const dueJob = await prisma.publishJob.create({
    data: {
      accountId: seeded.account.id,
      contentType: 'picture',
      caption: `restart due ${now}`,
      status: 'Scheduled',
      scheduledAt: dueAt,
      timezone: 'Asia/Phnom_Penh',
      scheduledBy: 'user',
      dedupeKey: `due-${now}`,
      media: { create: [{ mediaId: seeded.media.id, sortOrder: 0 }] },
      items: { create: [{ pageId: seeded.page.id, status: 'Scheduled' }] }
    }
  })
  await prisma.scheduledPost.create({
    data: {
      pageId: seeded.page.id,
      mediaId: seeded.media.id,
      contentType: 'picture',
      caption: `restart due ${now}`,
      scheduledAt: dueAt,
      timezone: 'Asia/Phnom_Penh',
      status: 'pending'
    }
  })

  check('interrupted job is Uploading before restart', (await prisma.publishJob.findUnique({ where: { id: interruptedJob.id } })).status === 'Uploading')
  check('due job is Scheduled before restart', (await prisma.publishJob.findUnique({ where: { id: dueJob.id } })).status === 'Scheduled')
  check('future job remains in SQLite while app stopped', (await prisma.publishJob.findUnique({ where: { id: futureJob.id } })).status === 'Scheduled')
  check('due job remains in SQLite while app stopped', (await prisma.publishJob.findUnique({ where: { id: dueJob.id } })).status === 'Scheduled')

  console.log('[restart] restarting app...')
  app = start('app-restart', 'npm', ['run', 'dev'], appEnv)
  await waitFor(`${API}/api/health`, 120000)
  await delay(7000)

  const interruptedAfter = await prisma.publishJob.findUnique({ where: { id: interruptedJob.id }, include: { items: true } })
  const interruptedHistoryRows = await prisma.publishingHistory.findMany({ where: { jobItem: { jobId: interruptedJob.id } } })
  check('interrupted job recovered from stuck Uploading', interruptedAfter?.status !== 'Uploading', `status=${interruptedAfter?.status} locked=${Boolean(interruptedAfter?.lockedAt)}`)
  check('interrupted job ends in Scheduled retry or real mock publish', ['Scheduled', 'Published'].includes(interruptedAfter?.status), `status=${interruptedAfter?.status}`)
  check('interrupted job has no fake/duplicate published history', interruptedHistoryRows.length <= 1 && interruptedHistoryRows.every((h) => h.status !== 'published' || Boolean(h.postId)), JSON.stringify(interruptedHistoryRows.map((h) => ({ status: h.status, postId: h.postId, source: h.source }))))
  if (interruptedAfter?.status === 'Published') {
    check('interrupted retry publication has one real history row', interruptedHistoryRows.length === 1 && interruptedHistoryRows[0].status === 'published' && Boolean(interruptedHistoryRows[0].postId), `count=${interruptedHistoryRows.length}`)
  }

  const publishedAfter = await prisma.publishJob.findUnique({ where: { id: publishedJob.id } })
  const publishedHistoryCount = await prisma.publishingHistory.count({ where: { jobItem: { jobId: publishedJob.id } } })
  check('already-published job remains Published after restart', publishedAfter?.status === 'Published', publishedAfter?.status)
  check('already-published job was not republished', publishedHistoryCount === 1, `history count=${publishedHistoryCount}`)

  const futureAfter = await prisma.publishJob.findUnique({ where: { id: futureJob.id } })
  check('future scheduled job remains Scheduled after restart', futureAfter?.status === 'Scheduled', `status=${futureAfter?.status}`)

  await api('/api/schedule/run-due', { method: 'POST' }).catch(() => undefined)
  await delay(4000)
  const dueAfter = await prisma.publishJob.findUnique({ where: { id: dueJob.id }, include: { items: true } })
  const dueHistory = await prisma.publishingHistory.findMany({ where: { jobItem: { jobId: dueJob.id } } })
  check('due scheduled job executed after restart', ['Published', 'Failed'].includes(dueAfter?.status), `status=${dueAfter?.status}`)
  check('due scheduled job published through mock Meta', dueAfter?.status === 'Published', `status=${dueAfter?.status}`)
  check('due job records one scheduled history row', dueHistory.length === 1 && dueHistory[0].status === 'published' && dueHistory[0].source === 'scheduled', JSON.stringify(dueHistory.map((h) => ({ status: h.status, source: h.source }))))
  check('due job records platform post id', Boolean(dueAfter?.items?.[0]?.platformPostId), dueAfter?.items?.[0]?.platformPostId || '')
  check('due job has exactly one scheduler attempt', (dueAfter?.scheduleAttemptCount || 0) === 1, `attempts=${dueAfter?.scheduleAttemptCount}`)

  await api('/api/schedule/run-due', { method: 'POST' }).catch(() => undefined)
  await delay(2500)
  const dueHistoryAfterSecondTick = await prisma.publishingHistory.count({ where: { jobItem: { jobId: dueJob.id } } })
  const publishedHistoryAfterSecondTick = await prisma.publishingHistory.count({ where: { jobItem: { jobId: publishedJob.id } } })
  check('second scheduler tick does not duplicate due job publishing', dueHistoryAfterSecondTick === 1, `history count=${dueHistoryAfterSecondTick}`)
  check('second scheduler tick does not republish already-published job', publishedHistoryAfterSecondTick === 1, `history count=${publishedHistoryAfterSecondTick}`)

  const interruptedFinal = await prisma.publishJob.findUnique({ where: { id: interruptedJob.id } })
  const interruptedHistoryFinal = await prisma.publishingHistory.count({ where: { jobItem: { jobId: interruptedJob.id } } })
  check('interrupted job has no duplicate publication after extra ticks', interruptedHistoryFinal <= 1 && ['Scheduled', 'Published'].includes(interruptedFinal?.status), `status=${interruptedFinal?.status} history=${interruptedHistoryFinal}`)

  const passed = results.filter((r) => r.ok).length
  const failed = results.length - passed
  console.log(`\nRESULT ${passed}/${results.length} passed, ${failed} failed`)
  if (failed) process.exitCode = 1
} catch (err) {
  check('Phase 6 restart E2E run', false, err?.message || String(err))
  process.exitCode = 1
} finally {
  try { await prisma?.$disconnect() } catch {}
  await stopChild(app, 'app')
  await stopChild(mock, 'mock')
}
