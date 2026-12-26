import { execFile } from 'child_process'
import fs from 'fs'
import path from 'path'
import https from 'https'
import http from 'http'
import { getDb } from '../db'
import { getRuntimePaths } from '../runtimePaths'
import { logAudit } from './auditService'

const KNOWN_PATHS = [
  'C:\\LDPlayer\\LDPlayer9\\ldconsole.exe',
  'C:\\LDPlayer\\LDPlayer4.0\\ldconsole.exe',
  'C:\\Program Files\\LDPlayer\\LDPlayer9\\ldconsole.exe',
  'C:\\Program Files (x86)\\LDPlayer\\LDPlayer9\\ldconsole.exe',
  'D:\\LDPlayer\\LDPlayer9\\ldconsole.exe',
  'C:\\LDPlayer9\\ldconsole.exe'
]

let cachedConsolePath: string | null = null

function run(exe: string, args: string[], timeout = 15_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(exe, args, { timeout, windowsHide: true }, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr?.trim() || err.message))
      resolve(stdout.trim())
    })
  })
}

export async function findLdConsolePath(): Promise<string | null> {
  if (cachedConsolePath && fs.existsSync(cachedConsolePath)) return cachedConsolePath

  const db = getDb()
  const saved = await db.appSetting.findUnique({ where: { key: 'ldplayer.consolePath' } })
  if (saved?.value && fs.existsSync(saved.value)) {
    cachedConsolePath = saved.value
    return cachedConsolePath
  }

  for (const p of KNOWN_PATHS) {
    if (fs.existsSync(p)) {
      cachedConsolePath = p
      await db.appSetting.upsert({ where: { key: 'ldplayer.consolePath' }, create: { key: 'ldplayer.consolePath', value: p }, update: { value: p } })
      return cachedConsolePath
    }
  }
  return null
}

export async function setLdConsolePath(consolePath: string): Promise<{ ok: boolean; error?: string }> {
  if (!consolePath || !fs.existsSync(consolePath)) return { ok: false, error: 'File not found' }
  if (!consolePath.toLowerCase().endsWith('ldconsole.exe')) return { ok: false, error: 'Must point to ldconsole.exe' }

  const db = getDb()
  await db.appSetting.upsert({ where: { key: 'ldplayer.consolePath' }, create: { key: 'ldplayer.consolePath', value: consolePath }, update: { value: consolePath } })
  cachedConsolePath = consolePath
  await logAudit({ action: 'ldplayer.path_set', message: `LDPlayer console path set to ${consolePath}` })
  return { ok: true }
}

export async function getLdPlayerSetup(): Promise<{ installed: boolean; consolePath: string | null; version: string | null }> {
  const consolePath = await findLdConsolePath()
  if (!consolePath) return { installed: false, consolePath: null, version: null }

  let version: string | null = null
  try {
    const out = await run(consolePath, ['version'])
    version = out || null
  } catch {}

  return { installed: true, consolePath, version }
}

type RawEmulator = { index: number; name: string; running: boolean }

async function listRawEmulators(): Promise<RawEmulator[]> {
  const consolePath = await findLdConsolePath()
  if (!consolePath) return []

  try {
    const out = await run(consolePath, ['list2'])
    if (!out) return []

    return out.split('\n').filter(Boolean).map((line) => {
      const parts = line.split(',')
      const index = parseInt(parts[0], 10)
      const name = parts[1] || `LDPlayer-${index}`
      const running = parts[4] === '1' || parts[2] === '1'
      return { index, name, running }
    })
  } catch {
    return []
  }
}

export async function syncEmulators(): Promise<any[]> {
  const db = getDb()
  const raw = await listRawEmulators()

  for (const emu of raw) {
    await db.ldEmulator.upsert({
      where: { index: emu.index },
      create: {
        name: emu.name,
        index: emu.index,
        status: emu.running ? 'online' : 'offline',
        lastSeenAt: new Date()
      },
      update: {
        name: emu.name,
        status: emu.running ? 'online' : 'offline',
        lastSeenAt: new Date()
      }
    })
  }

  const rawIndexes = raw.map((e) => e.index)
  if (rawIndexes.length > 0) {
    await db.ldEmulator.updateMany({
      where: { index: { notIn: rawIndexes } },
      data: { status: 'offline' }
    })
  }

  return db.ldEmulator.findMany({
    include: { account: { select: { id: true, accountName: true, connectionStatus: true } }, postJobs: { include: { page: { select: { id: true, pageName: true, pageId: true } }, media: { select: { id: true, filename: true, originalName: true, mediaType: true, duration: true } } }, orderBy: { createdAt: 'desc' } } },
    orderBy: { index: 'asc' }
  })
}

export async function listEmulators(): Promise<any[]> {
  const db = getDb()
  return db.ldEmulator.findMany({
    include: { account: { select: { id: true, accountName: true, connectionStatus: true } }, postJobs: { include: { page: { select: { id: true, pageName: true, pageId: true } }, media: { select: { id: true, filename: true, originalName: true, mediaType: true, duration: true } } }, orderBy: { createdAt: 'desc' } } },
    orderBy: { index: 'asc' }
  })
}

export async function launchEmulator(index: number): Promise<{ ok: boolean; error?: string }> {
  const consolePath = await findLdConsolePath()
  if (!consolePath) return { ok: false, error: 'LDPlayer not found' }

  try {
    await run(consolePath, ['launch', '--index', String(index)], 30_000)
    const db = getDb()
    await db.ldEmulator.updateMany({ where: { index }, data: { status: 'online', lastSeenAt: new Date(), lastError: null } })
    await logAudit({ action: 'ldplayer.launch', message: `Launched LDPlayer index ${index}` })
    return { ok: true }
  } catch (err: any) {
    return { ok: false, error: err.message }
  }
}

export async function quitEmulator(index: number): Promise<{ ok: boolean; error?: string }> {
  const consolePath = await findLdConsolePath()
  if (!consolePath) return { ok: false, error: 'LDPlayer not found' }

  try {
    await run(consolePath, ['quit', '--index', String(index)])
    const db = getDb()
    await db.ldEmulator.updateMany({ where: { index }, data: { status: 'offline', lastSeenAt: new Date() } })
    await logAudit({ action: 'ldplayer.quit', message: `Stopped LDPlayer index ${index}` })
    return { ok: true }
  } catch (err: any) {
    return { ok: false, error: err.message }
  }
}

export async function linkAccountToEmulator(emulatorId: string, accountId: string | null): Promise<any> {
  const db = getDb()
  return db.ldEmulator.update({
    where: { id: emulatorId },
    data: { accountId },
    include: { account: { select: { id: true, accountName: true, connectionStatus: true } } }
  })
}

export async function createPostJob(params: {
  emulatorId: string
  pageId: string
  mediaId?: string | null
  mediaUrl?: string | null
  caption?: string
  hashtags?: string
  scheduledAt?: string | null
  postMethod?: string
}): Promise<any> {
  const db = getDb()
  if (!params.mediaId && !params.mediaUrl) throw new Error('Provide either a media file or a download URL')

  const emulator = await db.ldEmulator.findUnique({ where: { id: params.emulatorId } })
  if (!emulator) throw new Error('Emulator not found')

  const page = await db.facebookPage.findUnique({ where: { id: params.pageId } })
  if (!page) throw new Error('Page not found')

  const job = await db.ldPostJob.create({
    data: {
      emulatorId: params.emulatorId,
      pageId: params.pageId,
      mediaId: params.mediaId || null,
      mediaUrl: params.mediaUrl || null,
      caption: params.caption || null,
      hashtags: params.hashtags || null,
      scheduledAt: params.scheduledAt ? new Date(params.scheduledAt) : null,
      postMethod: params.postMethod || 'screen_tap'
    },
    include: {
      page: { select: { id: true, pageName: true } },
      media: { select: { id: true, filename: true, originalName: true } }
    }
  })

  await logAudit({ action: 'ldplayer.post_job_created', message: `Post job created for page ${page.pageName} on emulator ${emulator.name}` })
  return job
}

export async function listPostJobs(filters?: { emulatorId?: string; pageId?: string; status?: string }): Promise<any[]> {
  const db = getDb()
  const where: any = {}
  if (filters?.emulatorId) where.emulatorId = filters.emulatorId
  if (filters?.pageId) where.pageId = filters.pageId
  if (filters?.status) where.status = filters.status

  return db.ldPostJob.findMany({
    where,
    include: {
      emulator: { select: { id: true, name: true, index: true } },
      page: { select: { id: true, pageName: true, pageId: true } },
      media: { select: { id: true, filename: true, originalName: true, mediaType: true, duration: true } }
    },
    orderBy: { createdAt: 'desc' }
  })
}

export async function updatePostJob(id: string, patch: { caption?: string; hashtags?: string; scheduledAt?: string | null; status?: string; mediaId?: string | null; mediaUrl?: string | null }): Promise<any> {
  const db = getDb()
  const data: any = {}
  if (patch.caption !== undefined) data.caption = patch.caption
  if (patch.hashtags !== undefined) data.hashtags = patch.hashtags
  if (patch.scheduledAt !== undefined) data.scheduledAt = patch.scheduledAt ? new Date(patch.scheduledAt) : null
  if (patch.status !== undefined) data.status = patch.status
  if (patch.mediaId !== undefined) data.mediaId = patch.mediaId
  if (patch.mediaUrl !== undefined) data.mediaUrl = patch.mediaUrl

  return db.ldPostJob.update({ where: { id }, data, include: { page: { select: { id: true, pageName: true } }, media: { select: { id: true, filename: true, originalName: true } } } })
}

export async function deletePostJob(id: string): Promise<void> {
  const db = getDb()
  await db.ldPostJob.delete({ where: { id } })
}

export async function downloadVideoFromUrl(url: string): Promise<{ filePath: string; filename: string }> {
  const { mediaRoot } = getRuntimePaths()
  const downloadsDir = path.join(mediaRoot, 'ld-downloads')
  fs.mkdirSync(downloadsDir, { recursive: true })

  const urlObj = new URL(url)
  const basename = path.basename(urlObj.pathname).replace(/[^a-zA-Z0-9._-]/g, '_') || 'video.mp4'
  const filename = `${Date.now()}_${basename}`
  const filePath = path.join(downloadsDir, filename)

  const getter = urlObj.protocol === 'https:' ? https : http

  return new Promise((resolve, reject) => {
    const req = getter.get(url, { timeout: 120_000 }, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        downloadVideoFromUrl(res.headers.location).then(resolve).catch(reject)
        return
      }
      if (!res.statusCode || res.statusCode >= 400) {
        reject(new Error(`Download failed: HTTP ${res.statusCode}`))
        return
      }
      const ws = fs.createWriteStream(filePath)
      res.pipe(ws)
      ws.on('finish', () => resolve({ filePath, filename }))
      ws.on('error', reject)
    })
    req.on('error', reject)
    req.on('timeout', () => { req.destroy(); reject(new Error('Download timed out')) })
  })
}
