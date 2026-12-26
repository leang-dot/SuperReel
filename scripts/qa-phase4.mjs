import 'dotenv/config'
import fs from 'node:fs/promises'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'

const BASE = process.env.SUPERREEL_API || 'http://127.0.0.1:4310'
const results = []
const prisma = new PrismaClient()
const tmpDir = path.join(process.cwd(), 'artifacts', 'phase4-qa')
const folderIds = []
const fileIds = []

function check(name, ok, detail = '') {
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

async function raw(endpoint, init) {
  const res = await fetch(`${BASE}${endpoint}`, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init
  })
  const body = await res.json().catch(() => ({}))
  return { res, body }
}

async function exists(target) {
  try {
    await fs.access(target)
    return true
  } catch {
    return false
  }
}

try {
  const health = await api('/api/health')
  check('backend health', Boolean(health.ok || health.time), health.time || '')

  const initialFolders = await api('/api/media/folders')
  check('default media folders available', initialFolders.length >= 5, `${initialFolders.length} folders`)
  const drafts = initialFolders.find((f) => f.folderName === 'Drafts' && f.scope === 'system')
  check('Drafts system folder found', Boolean(drafts))

  const stamp = Date.now()
  let folder = await api('/api/media/folders', {
    method: 'POST',
    body: JSON.stringify({ folderName: `QA Library ${stamp}`, parentId: drafts.id })
  })
  folderIds.push(folder.id)
  check('create nested media folder', folder.parentFolderId === drafts.id && await exists(folder.path), folder.path)

  const originalPath = folder.path
  folder = await api(`/api/media/folders/${folder.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ folderName: `QA Library ${stamp} renamed` })
  })
  check(
    'rename folder updates path and disk',
    folder.folderName.endsWith('renamed') && folder.path.endsWith('renamed') && await exists(folder.path) && !await exists(originalPath),
    folder.path
  )

  const targetFolder = await api('/api/media/folders', {
    method: 'POST',
    body: JSON.stringify({ folderName: `QA Move ${stamp}`, parentId: drafts.id })
  })
  folderIds.push(targetFolder.id)
  check('create move target folder', Boolean(targetFolder.id) && await exists(targetFolder.path))

  await fs.mkdir(tmpDir, { recursive: true })
  const pngBytes = Buffer.concat([
    Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'),
    Buffer.from(`QA-${stamp}`)
  ])
  const videoBytes = Buffer.from(`QA MP4 payload ${stamp}`)
  const pngPath = path.join(tmpDir, `source-${stamp}.png`)
  const videoPath = path.join(tmpDir, `source-${stamp}.mp4`)
  await fs.writeFile(pngPath, pngBytes)
  await fs.writeFile(videoPath, videoBytes)

  const imported = await api('/api/media/import', {
    method: 'POST',
    body: JSON.stringify({ filePaths: [pngPath, videoPath], folderId: folder.id })
  })
  check('import files from disk', imported.imported === 2 && imported.files.length === 2, `${imported.imported} imported, ${imported.skipped} skipped`)
  fileIds.push(...imported.files.map((f) => f.id))
  check('imported metadata correct', imported.files.some((f) => f.mediaType === 'image') && imported.files.some((f) => f.mediaType === 'video'))
  const copiedToLibrary = await Promise.all(imported.files.map((f) => f.filePath.startsWith(folder.path) && exists(f.filePath)))
  check('imported files copied into library folder', copiedToLibrary.every(Boolean), imported.files.map((f) => f.filePath).join(' | '))

  const duplicate = await api('/api/media/import', {
    method: 'POST',
    body: JSON.stringify({ filePaths: [pngPath], folderId: folder.id })
  })
  check('duplicate import is skipped by checksum', duplicate.imported === 0 && duplicate.skipped === 1)

  const uploadBytes = Buffer.concat([pngBytes, Buffer.from('upload')])
  const uploadName = `upload-${stamp}.png`
  const uploaded = await api('/api/media/upload', {
    method: 'POST',
    body: JSON.stringify({
      folderId: folder.id,
      files: [{ name: uploadName, mimeType: 'image/png', data: uploadBytes.toString('base64') }]
    })
  })
  check('upload file via API', uploaded.imported === 1 && uploaded.files[0]?.filename === uploadName, `${uploaded.imported} imported, ${uploaded.skipped} skipped`)
  if (uploaded.files[0]) fileIds.push(uploaded.files[0].id)

  const listed = await api(`/api/media/files?folderId=${folder.id}&type=image`)
  check('list endpoint filters by folder and type', listed.length >= 2 && listed.every((f) => f.mediaType === 'image'), `${listed.length} image(s)`)

  const imageFile = imported.files.find((f) => f.mediaType === 'image')
  const previewRes = await fetch(`${BASE}/api/media/files/${imageFile.id}/content`)
  const previewBytes = Buffer.from(await previewRes.arrayBuffer())
  check(
    'preview endpoint streams original bytes',
    previewRes.status === 200 && /image\/png/i.test(previewRes.headers.get('content-type') || '') && previewBytes.equals(pngBytes),
    `${previewRes.status} ${previewRes.headers.get('content-type')}`
  )

  const renamedFileName = `renamed-${stamp}.png`
  const updated = await api(`/api/media/files/${imageFile.id}`, {
    method: 'PATCH',
    body: JSON.stringify({
      filename: renamedFileName,
      description: 'QA media description',
      tags: ['qa', 'phase4'],
      publishingStatus: 'draft'
    })
  })
  const oldFilePath = imageFile.filePath
  check(
    'update media metadata and rename file',
    updated.filename === renamedFileName && updated.description === 'QA media description' && updated.publishingStatus === 'draft' &&
      JSON.parse(updated.tags).includes('qa') && await exists(updated.filePath) && !await exists(oldFilePath),
    updated.filePath
  )

  const moved = await api('/api/media/batch', {
    method: 'POST',
    body: JSON.stringify({ ids: [imageFile.id], action: 'move', folderId: targetFolder.id })
  })
  const afterMove = await prisma.mediaFile.findUnique({ where: { id: imageFile.id } })
  check(
    'batch move updates folder and disk location',
    moved.affected === 1 && afterMove?.folderId === targetFolder.id && afterMove.filePath.startsWith(targetFolder.path) && await exists(afterMove.filePath)
  )

  await api('/api/media/batch', {
    method: 'POST',
    body: JSON.stringify({ ids: [imageFile.id], action: 'status', publishingStatus: 'scheduled' })
  })
  await api('/api/media/batch', {
    method: 'POST',
    body: JSON.stringify({ ids: [imageFile.id], action: 'tags', tags: ['batch', 'qa2'] })
  })
  const afterBatch = await prisma.mediaFile.findUnique({ where: { id: imageFile.id } })
  check(
    'batch status and tags persist',
    afterBatch?.publishingStatus === 'scheduled' && JSON.parse(afterBatch.tags || '[]').includes('batch'),
    afterBatch?.tags || ''
  )

  await api(`/api/media/files/${imageFile.id}?deleteFromDisk=true`, { method: 'DELETE' })
  fileIds.splice(fileIds.indexOf(imageFile.id), 1)
  check('delete record from disk removes row and file', !await prisma.mediaFile.findUnique({ where: { id: imageFile.id } }) && !await exists(afterBatch.filePath))

  const remainingIds = fileIds.slice()
  const batchDelete = await api('/api/media/batch', {
    method: 'POST',
    body: JSON.stringify({ ids: remainingIds, action: 'delete', deleteFromDisk: true })
  })
  const remainingRows = await prisma.mediaFile.findMany({ where: { id: { in: remainingIds } } })
  check('batch delete removes selected records', batchDelete.affected === remainingIds.length && remainingRows.length === 0, `${batchDelete.affected}/${remainingIds.length}`)
  fileIds.length = 0

  const invalidUpload = await raw('/api/media/upload', {
    method: 'POST',
    body: JSON.stringify({ files: [{ name: 'notes.txt', mimeType: 'text/plain', data: Buffer.from('no').toString('base64') }] })
  })
  check('unsupported upload is skipped, not imported', invalidUpload.res.status === 200 && invalidUpload.body.data.imported === 0 && invalidUpload.body.data.skipped === 1)

  await api(`/api/media/folders/${folder.id}?deleteFromDisk=true`, { method: 'DELETE' })
  await api(`/api/media/folders/${targetFolder.id}?deleteFromDisk=true`, { method: 'DELETE' })
  folderIds.length = 0
  check('delete folders removes rows and directories', !await prisma.mediaFolder.findUnique({ where: { id: folder.id } }) && !await exists(folder.path) && !await exists(targetFolder.path))

  const recentLogs = await prisma.auditLog.findMany({
    where: { action: { in: ['media.folder_created', 'media.folder_renamed', 'media.import_paths', 'media.import_upload', 'media.file_updated', 'media.batch_move', 'media.file_deleted', 'media.folder_deleted'] } },
    orderBy: { createdAt: 'desc' },
    take: 30
  })
  const loggedActions = new Set(recentLogs.map((l) => l.action))
  check('media operations audited', ['media.folder_created', 'media.import_paths', 'media.import_upload', 'media.batch_move', 'media.file_deleted'].every((a) => loggedActions.has(a)), [...loggedActions].join(', '))
} catch (err) {
  check('Phase 4 QA run', false, err?.stack || err?.message || String(err))
} finally {
  for (const id of fileIds) {
    try { await api(`/api/media/files/${id}?deleteFromDisk=true`, { method: 'DELETE' }) } catch {}
  }
  for (const id of folderIds) {
    try { await api(`/api/media/folders/${id}?deleteFromDisk=true`, { method: 'DELETE' }) } catch {}
  }
  await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
  await prisma.$disconnect()
}

const failed = results.filter((r) => !r.ok)
console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`)
if (failed.length) process.exit(1)
