import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import 'dotenv/config'

export const ROOT = process.cwd()
export const ART = path.join(ROOT, 'artifacts', 'qa-runtime')
export const API = 'http://127.0.0.1:4310'
export const MOCK = 'http://127.0.0.1:4399'
export const UI = process.env.SUPERREEL_UI_URL || 'http://localhost:5173/#/'

export function assertIsolatedDb(dbPath) {
  const normalized = path.resolve(dbPath).replace(/\\/g, '/').toLowerCase()
  const allowed = path.resolve(ART).replace(/\\/g, '/').toLowerCase() + '/'
  if (!normalized.startsWith(allowed)) throw new Error(`Refusing to use non-isolated QA database: ${dbPath}`)
  if (normalized.includes('/prisma/dev.db')) throw new Error('Refusing to touch prisma/dev.db')
}

export function dbUrlFor(name) {
  const dbPath = path.join(ART, name).replace(/\\/g, '/')
  assertIsolatedDb(dbPath)
  return { dbPath, url: `file:${dbPath}` }
}

export function appEnv(databaseUrl) {
  return {
    ...process.env,
    DATABASE_URL: databaseUrl,
    MOCK_META_PORT: '4399',
    META_GRAPH_BASE_URL: MOCK,
    META_OAUTH_BASE_URL: MOCK,
    META_APP_ID: 'mock_app_id',
    META_APP_SECRET: 'mock_app_secret',
    APP_ENCRYPTION_KEY: process.env.APP_ENCRYPTION_KEY || 'ThTbmdroPH6Zrd7g4itu0tQaq221/OnVHytmv9GKsGQ=',
    DEFAULT_TIMEZONE: 'Asia/Phnom_Penh',
    PORT: '4310',
    SUPERREEL_BROWSER_HEADLESS: '1'
  }
}

export function start(name, cmd, args, env) {
  const child = spawn(cmd, args, {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32'
  })
  if (process.env.QA_DEBUG) child.stdout.on('data', (d) => process.stdout.write(`[${name}] ${d}`))
  child.stderr.on('data', (d) => process.stderr.write(`[${name}:err] ${d}`))
  return child
}

export async function stopChild(child, name) {
  if (!child || child.exitCode !== null) return
  try {
    if (process.platform === 'win32') {
      await new Promise((resolve) => {
        const killer = spawn('taskkill', ['/PID', String(child.pid), '/T'], { stdio: 'ignore', shell: false })
        killer.on('exit', resolve)
        killer.on('error', resolve)
      })
    } else child.kill('SIGTERM')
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

export async function waitFor(url, timeoutMs = 120000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    try { const res = await fetch(url); if (res.ok) return } catch {}
    await delay(500)
  }
  throw new Error(`Timeout waiting for ${url}`)
}

export async function migrate(databaseUrl) {
  await new Promise((resolve, reject) => {
    const child = spawn('npx', ['prisma', 'migrate', 'deploy'], {
      cwd: ROOT,
      env: appEnv(databaseUrl),
      stdio: process.env.QA_DEBUG ? 'inherit' : 'ignore',
      shell: process.platform === 'win32'
    })
    child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`Prisma migrate failed with ${code}`)))
    child.on('error', reject)
  })
}

export async function resetDb(dbPath) {
  await fs.mkdir(ART, { recursive: true })
  assertIsolatedDb(dbPath)
  for (const suffix of ['', '-journal', '-wal', '-shm']) await fs.rm(dbPath + suffix, { force: true })
}

export async function api(endpoint, init) {
  const res = await fetch(`${API}${endpoint}`, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init
  })
  const body = await res.json().catch(() => ({ ok: false, error: 'Invalid JSON' }))
  if (!res.ok || !body.ok) throw new Error(body.error || `HTTP ${res.status}`)
  return body.data ?? body
}

export async function apiRaw(endpoint, init) {
  const res = await fetch(`${API}${endpoint}`, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init
  })
  const body = await res.json().catch(() => ({ ok: false, error: 'Invalid JSON' }))
  return { status: res.status, body }
}

export async function seedAccountAndMedia(label, check = () => {}) {
  const created = await api('/api/accounts', {
    method: 'POST',
    body: JSON.stringify({ accountName: `${label} ${Date.now()}` })
  })
  const login = await api(`/api/auth/meta/login?accountId=${encodeURIComponent(created.id)}`)
  const callback = await fetch(`${API}/api/auth/meta/callback?code=mock_code&state=${encodeURIComponent(login.state)}`, { redirect: 'manual' })
  check(`${label}: mock OAuth callback succeeds`, callback.ok, `HTTP ${callback.status}`)
  const account = await api(`/api/accounts/${created.id}`)
  const pages = account.pages || []
  check(`${label}: connected Pages are synchronized`, pages.length >= 2, `count=${pages.length}`)

  const folder = await api('/api/media/folders', {
    method: 'POST',
    body: JSON.stringify({ folderName: `${label} Media ${Date.now()}` })
  })
  const tmp = path.join(ROOT, 'artifacts', label.toLowerCase().replace(/\s+/g, '-'))
  await fs.mkdir(tmp, { recursive: true })
  const imagePath = path.join(tmp, 'picture.png')
  const videoPath = path.join(tmp, 'reel.mp4')
  await fs.writeFile(imagePath, Buffer.concat([
    Buffer.from('89504E470D0A1A0A0000000D49484452', 'hex'),
    Buffer.from(`${label} image ${Date.now()}`)
  ]))
  await fs.writeFile(videoPath, Buffer.concat([
    Buffer.from('000000186674797069736F6D69736F703432', 'hex'),
    Buffer.from(`${label} video ${Date.now()}`)
  ]))
  const imported = await api('/api/media/import', {
    method: 'POST',
    body: JSON.stringify({ filePaths: [imagePath, videoPath], folderId: folder.id })
  })
  const image = (imported.files || []).find((f) => f.mediaType === 'image')
  const video = (imported.files || []).find((f) => f.mediaType === 'video')
  check(`${label}: image and video imported`, Boolean(image?.id && video?.id), `files=${imported.files?.length || 0}`)
  if (!image?.id || !video?.id) throw new Error('Media import did not return image and video.')

  const goodPages = pages.filter((p) => p.pageId !== 'mock_page_fail')
  const failPage = pages.find((p) => p.pageId === 'mock_page_fail')
  return { account, pages, page: goodPages[0], secondPage: goodPages[1] || goodPages[0], failPage, folder, image, video }
}

export function summarize(results) {
  const passed = results.filter((r) => r.ok).length
  const failed = results.length - passed
  console.log(`\nRESULT ${passed}/${results.length} passed, ${failed} failed`)
  if (failed) process.exitCode = 1
}
