import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { getDb } from '../db'
import { logAudit } from './auditService'
import { getRuntimePaths } from '../runtimePaths'

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif'])
const VIDEO_EXT = new Set(['.mp4', '.mov', '.mkv', '.webm'])
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024

export type MediaImportResult = {
  imported: number
  skipped: number
  files: any[]
}

export function getMediaRoot(): string {
  return getRuntimePaths().mediaRoot
}

function ensureDir(p: string) {
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true })
}

function sanitizeName(value: string): string {
  const base = path.basename(String(value || '')).replace(/[<>:"|?*\u0000-\u001F]/g, '_').trim()
  const cleaned = base.replace(/^\.+$/, 'media').slice(0, 180)
  return cleaned || 'media'
}

function isInsideMediaRoot(target: string): boolean {
  const root = path.resolve(getMediaRoot())
  const resolved = path.resolve(target)
  return resolved === root || resolved.startsWith(root + path.sep)
}

function uniquePath(directory: string, desiredName: string): string {
  const name = sanitizeName(desiredName)
  let candidate = path.join(directory, name)
  let counter = 1
  while (fs.existsSync(candidate)) {
    const ext = path.extname(name)
    const stem = name.slice(0, name.length - ext.length) || 'media'
    candidate = path.join(directory, `${stem} (${counter})${ext}`)
    counter += 1
  }
  return candidate
}

function uniqueDirectory(directory: string, desiredName: string): string {
  const name = sanitizeName(desiredName)
  let candidate = path.join(directory, name)
  let counter = 1
  while (fs.existsSync(candidate)) {
    candidate = path.join(directory, `${name} (${counter})`)
    counter += 1
  }
  return candidate
}

function checksumOfBuffer(buffer: Buffer): string {
  return crypto.createHash('sha1').update(buffer).digest('hex')
}

function checksumForFile(filePath: string): string | null {
  try {
    const stat = fs.statSync(filePath)
    if (stat.size > 200 * 1024 * 1024) return null
    return checksumOfBuffer(fs.readFileSync(filePath))
  } catch {
    return null
  }
}

function detectMediaType(filePath: string, providedMime?: string): 'image' | 'video' | null {
  const ext = path.extname(filePath).toLowerCase()
  if (IMAGE_EXT.has(ext) || providedMime?.startsWith('image/')) return 'image'
  if (VIDEO_EXT.has(ext) || providedMime?.startsWith('video/')) return 'video'
  return null
}

function mimeTypeFor(filePath: string, provided?: string | null): string {
  if (provided) return provided
  const ext = path.extname(filePath).toLowerCase()
  const map: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
    '.mkv': 'video/x-matroska',
    '.webm': 'video/webm'
  }
  return map[ext] || 'application/octet-stream'
}

export function normalizeTags(value: unknown): string | null {
  let tags: string[] = []
  if (Array.isArray(value)) {
    tags = value.filter((t): t is string => typeof t === 'string').map((t) => t.trim()).filter(Boolean)
  } else if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      if (Array.isArray(parsed)) tags = parsed.filter((t): t is string => typeof t === 'string')
      else tags = value.split(',').map((t) => t.trim()).filter(Boolean)
    } catch {
      tags = value.split(',').map((t) => t.trim()).filter(Boolean)
    }
  }
  return tags.length ? JSON.stringify([...new Set(tags)]) : null
}

async function resolveFolder(folderId?: string | null) {
  const db = getDb()
  if (folderId) {
    const folder = await db.mediaFolder.findUnique({ where: { id: folderId } })
    if (!folder) throw new Error('Media folder not found')
    return folder
  }
  const root = getMediaRoot()
  let folder = await db.mediaFolder.findFirst({ where: { path: path.join(root, 'Drafts') } })
  if (!folder) {
    folder = await db.mediaFolder.findFirst({ orderBy: { createdAt: 'asc' } })
  }
  if (!folder) throw new Error('No media folder available')
  return folder
}

export async function ensureDefaultFolders(): Promise<void> {
  const root = getMediaRoot()
  const defaults = [
    'Shared/Videos',
    'Shared/Pictures',
    'Published',
    'Scheduled',
    'Drafts',
    'Failed'
  ]
  for (const rel of defaults) ensureDir(path.join(root, rel))

  const db = getDb()
  for (const rel of defaults) {
    const full = path.join(root, rel)
    await db.mediaFolder.upsert({
      where: { path: full },
      update: { folderName: path.basename(full) },
      create: {
        folderName: path.basename(full),
        path: full,
        scope: 'system'
      }
    })
  }
}

export async function listFolders() {
  const db = getDb()
  return db.mediaFolder.findMany({
    orderBy: [{ scope: 'asc' }, { path: 'asc' }],
    include: { _count: { select: { files: true, children: true } } }
  })
}

export async function listMediaFiles(params: { folderId?: string; type?: string; q?: string }) {
  const db = getDb()
  return db.mediaFile.findMany({
    where: {
      folderId: params.folderId || undefined,
      mediaType: params.type && params.type !== 'all' ? params.type : undefined,
      OR: params.q
        ? [
            { filename: { contains: params.q } },
            { originalName: { contains: params.q } },
            { description: { contains: params.q } },
            { tags: { contains: params.q } }
          ]
        : undefined
    },
    orderBy: { createdAt: 'desc' },
    include: { folder: { select: { id: true, folderName: true, path: true } } },
    take: 500
  })
}

export async function createFolder(params: { folderName: string; parentId?: string | null }): Promise<any> {
  const db = getDb()
  const name = sanitizeName(params.folderName)
  let parentPath = getMediaRoot()
  if (params.parentId) {
    const parent = await db.mediaFolder.findUnique({ where: { id: params.parentId } })
    if (!parent) throw new Error('Parent folder not found')
    if (!isInsideMediaRoot(parent.path)) throw new Error('New folders can only be created inside the local media library')
    parentPath = parent.path
  }

  const full = uniqueDirectory(parentPath, name)
  ensureDir(full)
  const folder = await db.mediaFolder.create({
    data: {
      folderName: path.basename(full),
      path: full,
      scope: 'library',
      parentFolderId: params.parentId || null
    },
    include: { _count: { select: { files: true, children: true } } }
  })
  await logAudit({ action: 'media.folder_created', message: `Created media folder ${full}` })
  return folder
}

export async function renameFolder(id: string, folderName: string): Promise<any> {
  const db = getDb()
  const folder = await db.mediaFolder.findUnique({ where: { id } })
  if (!folder) throw new Error('Media folder not found')
  if (!isInsideMediaRoot(folder.path)) throw new Error('Only local library folders can be renamed')

  const name = sanitizeName(folderName)
  const oldPath = path.resolve(folder.path)
  const newPath = path.join(path.dirname(oldPath), name)
  const root = path.resolve(getMediaRoot())
  if (newPath === root || newPath.startsWith(root + path.sep) === false) {
    throw new Error('Invalid folder name')
  }
  if (newPath !== oldPath && fs.existsSync(newPath)) throw new Error('A folder with that name already exists')
  if (newPath !== oldPath && fs.existsSync(oldPath)) fs.renameSync(oldPath, newPath)

  await db.mediaFolder.update({ where: { id }, data: { folderName: name, path: newPath } })

  if (newPath !== oldPath) {
    const prefix = oldPath + path.sep
    const descendants = await db.mediaFolder.findMany({
      where: { path: { startsWith: prefix } },
      orderBy: { path: 'desc' }
    })
    for (const child of descendants) {
      await db.mediaFolder.update({
        where: { id: child.id },
        data: { path: newPath + child.path.slice(oldPath.length) }
      })
    }
    const files = await db.mediaFile.findMany({ where: { filePath: { startsWith: prefix } } })
    for (const file of files) {
      await db.mediaFile.update({
        where: { id: file.id },
        data: { filePath: newPath + file.filePath.slice(oldPath.length) }
      })
    }
  }

  await logAudit({ action: 'media.folder_renamed', message: `Renamed media folder to ${name}` })
  return db.mediaFolder.findUnique({ where: { id }, include: { _count: { select: { files: true, children: true } } } })
}

/** Deleting this media would silently change or break a post that is still going out. */
async function assertMediaNotInUse(mediaIds: string[], folderIds: string[] = []): Promise<void> {
  const db = getDb()
  const jobs = await db.publishJob.count({
    where: { status: { in: ['Draft', 'Ready', 'Scheduled', 'Uploading', 'Failed'] }, media: { some: { mediaId: { in: mediaIds } } } }
  })
  const tasks = await db.automationTask.findMany({
    where: { status: { in: ['active', 'paused', 'pending_approval'] } },
    select: { name: true, mediaSelection: true, mediaFolderId: true, mediaIds: true }
  })
  const wanted = new Set(mediaIds)
  const task = tasks.find((t) => {
    if (t.mediaSelection === 'folder') return Boolean(t.mediaFolderId && folderIds.includes(t.mediaFolderId))
    try { return (JSON.parse(t.mediaIds || '[]') as string[]).some((id) => wanted.has(id)) } catch { return false }
  })
  if (!jobs && !task) return
  const uses = [jobs ? `${jobs} post(s) that are not published yet` : '', task ? `the automation task "${task.name}"` : ''].filter(Boolean)
  throw Object.assign(new Error(`This media is used by ${uses.join(' and ')}. Cancel or change that first.`), { status: 409 })
}

export async function deleteFolder(id: string, deleteFiles = false): Promise<{ folders: number; files: number }> {
  const db = getDb()
  const folder = await db.mediaFolder.findUnique({ where: { id } })
  if (!folder) return { folders: 0, files: 0 }

  const prefix = path.resolve(folder.path) + path.sep
  const descendants = await db.mediaFolder.findMany({
    where: { OR: [{ id }, { path: { startsWith: prefix } }] }
  })
  const folderIds = descendants.map((f) => f.id)
  const files = await db.mediaFile.findMany({ where: { folderId: { in: folderIds } } })
  await assertMediaNotInUse(files.map((f) => f.id), folderIds)

  if (deleteFiles) {
    for (const file of files) {
      if (isInsideMediaRoot(file.filePath) && fs.existsSync(file.filePath)) {
        try { fs.unlinkSync(file.filePath) } catch {}
      }
    }
  }

  await db.mediaFile.deleteMany({ where: { folderId: { in: folderIds } } })
  await db.mediaFolder.deleteMany({ where: { id: { in: folderIds } } })

  if (deleteFiles) {
    for (const item of descendants) {
      if (isInsideMediaRoot(item.path) && fs.existsSync(item.path)) {
        try { fs.rmSync(item.path, { recursive: true, force: true }) } catch {}
      }
    }
  }

  await logAudit({
    action: 'media.folder_deleted',
    message: `Deleted media folder ${path.basename(folder.path)}`,
    metadata: { folders: folderIds.length, files: files.length, deleteFiles }
  })
  return { folders: folderIds.length, files: files.length }
}

export async function scanMediaFolder(folderPath: string): Promise<{ scanned: number; added: number; skipped: number }> {
  const db = getDb()
  if (!fs.existsSync(folderPath)) throw new Error('Folder does not exist')
  const stat = fs.statSync(folderPath)
  if (!stat.isDirectory()) throw new Error('Path is not a directory')

  const folderName = path.basename(folderPath)
  const folder = await db.mediaFolder.upsert({
    where: { path: folderPath },
    update: { folderName },
    create: { folderName, path: folderPath, scope: 'library' }
  })

  const entries = fs.readdirSync(folderPath, { withFileTypes: true })
  let scanned = 0
  let added = 0
  let skipped = 0

  for (const entry of entries) {
    if (!entry.isFile()) continue
    const full = path.join(folderPath, entry.name)
    const mediaType = detectMediaType(full)
    if (!mediaType) continue
    scanned += 1

    const existing = await db.mediaFile.findUnique({ where: { filePath: full } })
    if (existing) {
      skipped += 1
      continue
    }

    const st = fs.statSync(full)
    const checksum = checksumForFile(full)
    await db.mediaFile.create({
      data: {
        folderId: folder.id,
        filename: entry.name,
        originalName: entry.name,
        filePath: full,
        mediaType,
        mimeType: mimeTypeFor(full),
        fileSize: st.size,
        checksum,
        publishingStatus: 'ready'
      }
    })
    added += 1
  }

  await logAudit({
    action: 'media.scan',
    message: `Scanned folder ${folderPath}`,
    metadata: { scanned, added, skipped }
  })

  return { scanned, added, skipped }
}

async function indexCopiedFile(params: {
  sourcePath: string
  destinationPath: string
  originalName: string
  folderId: string
  mimeType?: string
  checksum: string
}): Promise<any> {
  const db = getDb()
  const mediaType = detectMediaType(params.destinationPath, params.mimeType)
  if (!mediaType) return null

  const stat = fs.statSync(params.destinationPath)
  return db.mediaFile.create({
    data: {
      folderId: params.folderId,
      filename: path.basename(params.destinationPath),
      originalName: sanitizeName(params.originalName),
      filePath: params.destinationPath,
      mediaType,
      mimeType: mimeTypeFor(params.destinationPath, params.mimeType),
      fileSize: stat.size,
      checksum: params.checksum,
      publishingStatus: 'ready'
    },
    include: { folder: { select: { id: true, folderName: true, path: true } } }
  })
}

export async function importFilesFromPaths(filePaths: unknown, folderId?: string | null): Promise<MediaImportResult> {
  const db = getDb()
  if (!Array.isArray(filePaths) || filePaths.some((p) => typeof p !== 'string')) {
    throw new Error('filePaths must be an array of strings')
  }
  const folder = await resolveFolder(folderId)
  ensureDir(folder.path)

  let imported = 0
  let skipped = 0
  const files: any[] = []

  for (const source of filePaths as string[]) {
    if (!fs.existsSync(source) || !fs.statSync(source).isFile()) {
      skipped += 1
      continue
    }
    const mediaType = detectMediaType(source)
    if (!mediaType) {
      skipped += 1
      continue
    }

    const checksum = checksumForFile(source)
    if (checksum) {
      const duplicate = await db.mediaFile.findFirst({ where: { checksum } })
      if (duplicate) {
        skipped += 1
        continue
      }
    }

    const destination = uniquePath(folder.path, path.basename(source))
    fs.copyFileSync(source, destination)
    const record = await indexCopiedFile({
      sourcePath: source,
      destinationPath: destination,
      originalName: path.basename(source),
      folderId: folder.id,
      checksum: checksum || checksumOfBuffer(fs.readFileSync(destination))
    })
    if (record) {
      files.push(record)
      imported += 1
    } else {
      try { fs.unlinkSync(destination) } catch {}
      skipped += 1
    }
  }

  await logAudit({
    action: 'media.import_paths',
    message: `Imported ${imported} media file(s)`,
    metadata: { imported, skipped }
  })
  return { imported, skipped, files }
}

export async function importUploadedFiles(uploads: unknown, folderId?: string | null): Promise<MediaImportResult> {
  const db = getDb()
  if (!Array.isArray(uploads)) throw new Error('files must be an array')
  const folder = await resolveFolder(folderId)
  ensureDir(folder.path)

  let imported = 0
  let skipped = 0
  const files: any[] = []

  for (const item of uploads as any[]) {
    const name = sanitizeName(item?.name || '')
    const mimeType = typeof item?.mimeType === 'string' ? item.mimeType : undefined
    const data = typeof item?.data === 'string' ? item.data : ''
    if (!data) {
      skipped += 1
      continue
    }
    let buffer: Buffer
    try {
      buffer = Buffer.from(data, 'base64')
    } catch {
      skipped += 1
      continue
    }
    if (!buffer.length || buffer.length > MAX_UPLOAD_BYTES) {
      skipped += 1
      continue
    }
    if (!detectMediaType(name, mimeType)) {
      skipped += 1
      continue
    }

    const checksum = checksumOfBuffer(buffer)
    const duplicate = await db.mediaFile.findFirst({ where: { checksum } })
    if (duplicate) {
      skipped += 1
      continue
    }

    const destination = uniquePath(folder.path, name)
    fs.writeFileSync(destination, buffer)
    const record = await indexCopiedFile({
      sourcePath: destination,
      destinationPath: destination,
      originalName: name,
      folderId: folder.id,
      mimeType,
      checksum
    })
    if (record) {
      files.push(record)
      imported += 1
    } else {
      try { fs.unlinkSync(destination) } catch {}
      skipped += 1
    }
  }

  await logAudit({
    action: 'media.import_upload',
    message: `Imported ${imported} uploaded media file(s)`,
    metadata: { imported, skipped }
  })
  return { imported, skipped, files }
}

export async function getMediaFileContent(id: string) {
  const db = getDb()
  const file = await db.mediaFile.findUnique({ where: { id } })
  if (!file || !fs.existsSync(file.filePath)) return null
  return {
    filename: file.filename,
    filePath: file.filePath,
    mimeType: mimeTypeFor(file.filePath, file.mimeType),
    size: fs.statSync(file.filePath).size
  }
}

export async function updateMediaFile(
  id: string,
  patch: { filename?: string; description?: string; tags?: unknown; publishingStatus?: string }
): Promise<any> {
  const db = getDb()
  const file = await db.mediaFile.findUnique({ where: { id } })
  if (!file) throw new Error('Media file not found')

  const data: any = {}
  if (patch.description !== undefined) data.description = String(patch.description).slice(0, 4000)
  if (patch.tags !== undefined) data.tags = normalizeTags(patch.tags)
  if (patch.publishingStatus !== undefined) {
    if (!['ready', 'draft', 'scheduled', 'published', 'failed'].includes(patch.publishingStatus)) {
      throw new Error('Invalid publishing status')
    }
    data.publishingStatus = patch.publishingStatus
  }
  if (patch.filename !== undefined) {
    const name = sanitizeName(patch.filename)
    const currentName = path.basename(file.filePath)
    if (name !== currentName) {
      const target = uniquePath(path.dirname(file.filePath), name)
      if (fs.existsSync(file.filePath)) fs.renameSync(file.filePath, target)
      data.filename = path.basename(target)
      data.filePath = target
    }
  }

  const updated = await db.mediaFile.update({ where: { id }, data, include: { folder: true } })
  await logAudit({ action: 'media.file_updated', message: `Updated media metadata for ${updated.filename}` })
  return updated
}

export async function deleteMediaFile(id: string, deleteFromDisk = false): Promise<void> {
  const db = getDb()
  const file = await db.mediaFile.findUnique({ where: { id } })
  if (!file) return
  await assertMediaNotInUse([id])
  if (deleteFromDisk && isInsideMediaRoot(file.filePath) && fs.existsSync(file.filePath)) {
    try { fs.unlinkSync(file.filePath) } catch {}
  }
  await db.mediaFile.delete({ where: { id } })
  await logAudit({
    action: 'media.file_deleted',
    message: `Removed media record ${file.filename}`,
    metadata: { deleteFromDisk }
  })
}

export async function batchMediaFiles(params: {
  ids: unknown
  action: 'delete' | 'move' | 'status' | 'tags'
  folderId?: string
  publishingStatus?: string
  tags?: unknown
  deleteFromDisk?: boolean
}): Promise<{ affected: number }> {
  const db = getDb()
  if (!Array.isArray(params.ids) || params.ids.some((id) => typeof id !== 'string')) {
    throw new Error('ids must be an array of strings')
  }
  const ids = [...new Set(params.ids as string[])].slice(0, 500)
  if (ids.length === 0) return { affected: 0 }

  if (params.action === 'delete') {
    await assertMediaNotInUse(ids) // Check everything first, so nothing is half deleted.
    for (const id of ids) await deleteMediaFile(id, params.deleteFromDisk === true)
    return { affected: ids.length }
  }

  if (params.action === 'move') {
    if (!params.folderId) throw new Error('folderId is required for move')
    const folder = await resolveFolder(params.folderId)
    ensureDir(folder.path)
    let affected = 0
    for (const id of ids) {
      const file = await db.mediaFile.findUnique({ where: { id } })
      if (!file || file.folderId === folder.id) continue
      const destination = uniquePath(folder.path, path.basename(file.filePath))
      if (fs.existsSync(file.filePath)) {
        try {
          fs.copyFileSync(file.filePath, destination)
          if (isInsideMediaRoot(file.filePath)) fs.unlinkSync(file.filePath)
        } catch {
          continue
        }
      }
      await db.mediaFile.update({
        where: { id },
        data: { folderId: folder.id, filePath: destination }
      })
      affected += 1
    }
    await logAudit({ action: 'media.batch_move', message: `Moved ${affected} media file(s)`, metadata: { affected } })
    return { affected }
  }

  if (params.action === 'status') {
    if (!['ready', 'draft', 'scheduled', 'published', 'failed'].includes(params.publishingStatus || '')) {
      throw new Error('Invalid publishing status')
    }
    const result = await db.mediaFile.updateMany({
      where: { id: { in: ids } },
      data: { publishingStatus: params.publishingStatus }
    })
    await logAudit({ action: 'media.batch_status', message: `Updated status for ${result.count} media file(s)` })
    return { affected: result.count }
  }

  const tags = normalizeTags(params.tags)
  const result = await db.mediaFile.updateMany({ where: { id: { in: ids } }, data: { tags } })
  await logAudit({ action: 'media.batch_tags', message: `Updated tags for ${result.count} media file(s)` })
  return { affected: result.count }
}
