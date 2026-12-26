import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { useOutletContext } from 'react-router-dom'
import {
  FolderOpen,
  RefreshCw,
  FolderSearch,
  Image as ImageIcon,
  Film,
  HardDrive,
  File,
  Plus,
  Pencil,
  Trash2,
  Upload,
  FolderPlus,
  Check,
  Move,
  Tag,
  X
} from 'lucide-react'
import { api } from '@/lib/api'
import type { LayoutContext } from '@/components/layout/AppLayout'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/field'
import { Badge } from '@/components/ui/badge'
import { EmptyState } from '@/components/EmptyState'
import { Notice } from '@/components/ui/notice'
import { useLatest } from '@/hooks/useLatest'
import { cn, formatBytes, statusTone } from '@/lib/utils'

type UploadItem = { name: string; mimeType: string; data: string }

const MIME_BY_EXT: Record<string, string> = {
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

function mimeForFile(file: File): string {
  if (file.type) return file.type
  return MIME_BY_EXT[file.name.slice(file.name.lastIndexOf('.')).toLowerCase()] || 'application/octet-stream'
}

function readUploadFiles(files: FileList | File[]): Promise<UploadItem[]> {
  return Promise.all(
    Array.from(files).map(
      (file) =>
        new Promise<UploadItem>((resolve, reject) => {
          const reader = new FileReader()
          reader.onerror = () => reject(new Error(`Could not read ${file.name}`))
          reader.onload = () => {
            const result = String(reader.result || '')
            const data = result.includes(',') ? result.slice(result.indexOf(',') + 1) : ''
            resolve({ name: file.name, mimeType: mimeForFile(file), data })
          }
          reader.readAsDataURL(file)
        })
    )
  )
}

export default function MediaLibraryPage() {
  const { refreshKey, setRefreshing } = useOutletContext<LayoutContext>()
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [folders, setFolders] = useState<any[]>([])
  const [files, setFiles] = useState<any[]>([])
  const [selectedFolderId, setSelectedFolderId] = useState<string>('')
  const [q, setQ] = useState('')
  const [type, setType] = useState('all')
  const [status, setStatus] = useState('all')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const latest = useLatest()
  const [notice, setNotice] = useState<string | null>(null)
  const [newFolderName, setNewFolderName] = useState('')
  const [renamingFolderId, setRenamingFolderId] = useState('')
  const [renameValue, setRenameValue] = useState('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [previewId, setPreviewId] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const [batchFolderId, setBatchFolderId] = useState('')
  const [batchStatus, setBatchStatus] = useState('draft')
  const [batchTags, setBatchTags] = useState('')
  const [batchDeleteFromDisk, setBatchDeleteFromDisk] = useState(false)
  const [deleteFromDisk, setDeleteFromDisk] = useState(false)
  const [edit, setEdit] = useState({ filename: '', description: '', tags: '', publishingStatus: 'ready' })

  const visibleFiles = useMemo(
    () => (status === 'all' ? files : files.filter((f) => f.publishingStatus === status)),
    [files, status]
  )
  const selectedFile = useMemo(
    () => files.find((f) => f.id === previewId) || null,
    [files, previewId]
  )
  const selectedFolder = folders.find((f) => f.id === selectedFolderId) || null

  async function load(folderId = selectedFolderId) {
    const isLatest = latest()
    setLoading(true)
    setRefreshing(true)
    try {
      const [f, m] = await Promise.all([
        api.folders(),
        api.mediaFiles({ folderId: folderId || undefined, type, q: q || undefined })
      ])
      if (!isLatest()) return
      setLoadError(null)
      setFolders(f)
      setFiles(m)
      setSelectedIds((prev) => prev.filter((id) => m.some((item) => item.id === id)))
      setPreviewId((prev) => (prev && m.some((item) => item.id === prev) ? prev : ''))
      setBatchFolderId((prev) => prev || f.find((item) => item.id !== folderId)?.id || '')
    } catch (e: any) {
      if (isLatest()) setLoadError(e.message || 'Failed to load media')
    } finally {
      if (isLatest()) { setLoading(false); setRefreshing(false) }
    }
  }

  useEffect(() => { void load() }, [refreshKey, selectedFolderId, type]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!selectedFile) return
    let tags: string[] = []
    try {
      const parsed = JSON.parse(selectedFile.tags || '[]')
      if (Array.isArray(parsed)) tags = parsed.filter((t: unknown) => typeof t === 'string')
    } catch {
      tags = (selectedFile.tags || '').split(',').map((t: string) => t.trim()).filter(Boolean)
    }
    setEdit({
      filename: selectedFile.filename || '',
      description: selectedFile.description || '',
      tags: tags.join(', '),
      publishingStatus: selectedFile.publishingStatus || 'ready'
    })
  }, [selectedFile?.id, selectedFile?.updatedAt]) // eslint-disable-line react-hooks/exhaustive-deps

  async function withBusy(key: string, action: () => Promise<void>) {
    setBusy(key)
    setError(null)
    setNotice(null)
    try {
      await action()
    } catch (e: any) {
      setError(e.message || 'Media action failed')
    } finally {
      setBusy(null)
    }
  }

  async function pickAndScan() {
    const dir = await window.desktop?.selectDirectory()
    if (!dir) return
    await withBusy('scan', async () => {
      const result = await api.scanMedia(dir)
      setNotice(`Scanned ${dir}. ${result.added} added, ${result.skipped} already indexed.`)
      await load()
    })
  }

  async function pickAndImport() {
    const paths = await window.desktop?.selectMediaFiles()
    if (!paths?.length) return
    await withBusy('import', async () => {
      const result = await api.importMediaFiles(paths, selectedFolderId || null)
      setNotice(`Imported ${result.imported} file(s); skipped ${result.skipped}.`)
      await load()
    })
  }

  async function uploadFiles(fileList: FileList | File[]) {
    const items = await readUploadFiles(fileList)
    if (!items.length) return
    await withBusy('upload', async () => {
      const result = await api.uploadMediaFiles(items, selectedFolderId || null)
      setNotice(`Uploaded ${result.imported} file(s); skipped ${result.skipped} (unsupported or duplicate).`)
      await load()
    })
  }

  async function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragOver(false)
    if (event.dataTransfer.files.length) await uploadFiles(event.dataTransfer.files)
  }

  async function createFolder() {
    if (!newFolderName.trim()) return
    await withBusy('create-folder', async () => {
      const folder = await api.createMediaFolder(newFolderName.trim(), selectedFolderId || null)
      setNewFolderName('')
      setSelectedFolderId(folder.id)
      setNotice(`Created folder "${folder.folderName}".`)
      await load(folder.id)
    })
  }

  async function saveFolderRename(folder: any) {
    if (!renameValue.trim()) return
    await withBusy(`rename-${folder.id}`, async () => {
      const updated = await api.renameMediaFolder(folder.id, renameValue.trim())
      setRenamingFolderId('')
      setNotice(`Renamed folder to "${updated.folderName}".`)
      if (selectedFolderId === folder.id) setSelectedFolderId(updated.id)
      await load()
    })
  }

  async function removeFolder(folder: any) {
    if (!confirm(`Delete folder "${folder.folderName}" and its media records? Files on disk will be kept.`)) return
    await withBusy(`delete-${folder.id}`, async () => {
      const result = await api.deleteMediaFolder(folder.id)
      if (selectedFolderId === folder.id) setSelectedFolderId('')
      setNotice(`Deleted folder and ${result.files} media record(s). Files on disk were kept.`)
      await load('')
    })
  }

  function toggleSelected(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  async function runBatch(body: Parameters<typeof api.batchMediaFiles>[0], message: string) {
    await withBusy('batch', async () => {
      const result = await api.batchMediaFiles(body)
      setNotice(`${message}: ${result.affected} file(s) affected.`)
      setSelectedIds([])
      await load()
    })
  }

  async function saveEdit() {
    if (!selectedFile) return
    await withBusy(`edit-${selectedFile.id}`, async () => {
      await api.updateMediaFile(selectedFile.id, {
        filename: edit.filename,
        description: edit.description,
        tags: edit.tags.split(',').map((tag) => tag.trim()).filter(Boolean),
        publishingStatus: edit.publishingStatus
      })
      setNotice('Media details updated.')
      await load()
    })
  }

  async function removeSelectedFile() {
    if (!selectedFile) return
    if (!confirm(deleteFromDisk ? `Delete "${selectedFile.filename}" from SuperReel and from your disk? You cannot undo it.` : `Remove "${selectedFile.filename}" from SuperReel? The file stays on your disk.`)) return
    await withBusy(`delete-${selectedFile.id}`, async () => {
      await api.deleteMediaFile(selectedFile.id, deleteFromDisk)
      setPreviewId('')
      setDeleteFromDisk(false)
      setNotice(deleteFromDisk ? 'Media record and file deleted.' : 'Media record deleted. File kept on disk.')
      await load()
    })
  }

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div>
          <h1 className="page-title">Media Library</h1>
          <p className="page-subtitle">
            Import, preview, organize, and batch-manage local videos and images. Publishing is never performed from this screen.
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Button variant="outline" onClick={() => load()} disabled={loading}>
            <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />Refresh
          </Button>
          <Button variant="outline" onClick={pickAndScan} disabled={busy === 'scan'}>
            <FolderSearch className="h-4 w-4" />Scan folder
          </Button>
          <Button variant="outline" onClick={pickAndImport} disabled={busy === 'import'}>
            <FolderOpen className="h-4 w-4" />Import files
          </Button>
          <Button onClick={() => fileInputRef.current?.click()} disabled={busy === 'upload'}>
            <Upload className="h-4 w-4" />{busy === 'upload' ? 'Uploading...' : 'Upload files'}
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,video/*,.mkv"
            multiple
            className="hidden"
            data-testid="media-upload-input"
            onChange={async (e) => {
              if (e.target.files?.length) await uploadFiles(e.target.files)
              e.target.value = ''
            }}
          />
        </div>
      </div>

      {loadError && <Notice tone="danger">{loadError}</Notice>}
      {error && <Notice tone="danger" onDismiss={() => setError(null)}>{error}</Notice>}
      {notice && <Notice tone="success" onDismiss={() => setNotice(null)}>{notice}</Notice>}

      <div className="grid gap-6 xl:grid-cols-[300px_1fr]">
        <Card className="min-h-[420px]">
          <CardHeader>
            <CardTitle>Folders</CardTitle>
            <CardDescription>Create and rename library folders. Files on disk are only removed when you ask for it.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex gap-2">
              <Input
                placeholder="New folder name"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && createFolder()}
              />
              <Button size="icon" title="Create folder" onClick={createFolder} disabled={!newFolderName.trim() || busy === 'create-folder'}>
                <FolderPlus className="h-4 w-4" />
              </Button>
            </div>
            <button
              onClick={() => setSelectedFolderId('')}
              className={cn(
                'w-full text-left rounded-md px-3 py-2 text-sm border',
                selectedFolderId === '' ? 'bg-primary/10 border-primary/20 text-info-text' : 'bg-background/30 hover:bg-accent border-transparent'
              )}
            >
              <div className="flex items-center gap-2">
                <HardDrive className="h-4 w-4" />
                <span className="font-medium">All media</span>
              </div>
            </button>
            <div className="space-y-1 max-h-[520px] overflow-auto pr-1">
              {folders.map((f) => (
                <div
                  key={f.id}
                  data-testid="media-folder"
                  className={cn(
                    'rounded-md border group',
                    selectedFolderId === f.id ? 'bg-primary/10 border-primary/20' : 'bg-background/30 border-transparent hover:bg-accent'
                  )}
                >
                  {renamingFolderId === f.id ? (
                    <div className="p-2 flex gap-1">
                      <Input
                        placeholder="Folder name"
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && saveFolderRename(f)}
                        autoFocus
                      />
                      <Button size="icon" title="Save folder name" onClick={() => saveFolderRename(f)}><Check className="h-4 w-4" /></Button>
                      <Button size="icon" variant="ghost" title="Cancel rename" onClick={() => setRenamingFolderId('')}><X className="h-4 w-4" /></Button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1 px-2 py-2">
                      <button onClick={() => setSelectedFolderId(f.id)} className="flex-1 min-w-0 text-left">
                        <div className="flex items-center gap-2 min-w-0">
                          <FolderOpen className="h-4 w-4 shrink-0" />
                          <span className="truncate text-sm font-medium">{f.folderName}</span>
                          <span className="ml-auto text-xs text-muted-foreground">{f._count?.files ?? 0}</span>
                        </div>
                        <p className="text-[11px] text-muted-foreground truncate mt-1">{f.path}</p>
                      </button>
                      {f.scope === 'library' && (
                        <div className="flex flex-col opacity-60 group-hover:opacity-100">
                          <button
                            title="Rename folder"
                            className="p-1 text-muted-foreground hover:text-foreground"
                            onClick={() => { setRenamingFolderId(f.id); setRenameValue(f.folderName) }}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            title="Delete folder"
                            className="p-1 text-muted-foreground hover:text-danger-text"
                            onClick={() => removeFolder(f)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
            {!loading && folders.length === 0 && <p className="text-sm text-muted-foreground p-2">No folders indexed yet.</p>}
          </CardContent>
        </Card>

        <Card className="min-h-[420px]">
          <CardHeader>
            <CardTitle>Media files</CardTitle>
            <CardDescription>
              {selectedFolder ? `Showing ${selectedFolder.folderName}` : 'Showing all indexed media'} · Drag files here to upload.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-col md:flex-row gap-3">
              <Input
                placeholder="Search media..."
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && load()}
              />
              <Select className="w-auto" value={type} onChange={(e) => setType(e.target.value)}>
                <option value="all">All types</option>
                <option value="video">Videos</option>
                <option value="image">Images</option>
              </Select>
              <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="all">All statuses</option>
                <option value="ready">Ready</option>
                <option value="draft">Draft</option>
                <option value="scheduled">Scheduled</option>
                <option value="published">Published</option>
                <option value="failed">Failed</option>
              </Select>
              <Button variant="outline" onClick={() => load()}>Search</Button>
            </div>

            {selectedIds.length > 0 && (
              <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-3" data-testid="media-batch-bar">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium">{selectedIds.length} selected</span>
                  <Button size="sm" variant="ghost" onClick={() => setSelectedIds([])}>Clear selection</Button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Select
                    className="h-9 px-2 w-auto"
                    value={batchFolderId}
                    onChange={(e) => setBatchFolderId(e.target.value)}
                    data-testid="media-batch-folder"
                  >
                    <option value="">Move to folder...</option>
                    {folders.map((f) => <option key={f.id} value={f.id}>{f.folderName}</option>)}
                  </Select>
                  <Button size="sm" variant="outline" disabled={!batchFolderId} onClick={() => runBatch({ ids: selectedIds, action: 'move', folderId: batchFolderId }, 'Moved')}>
                    <Move className="h-3.5 w-3.5" />Move
                  </Button>
                  <Select
                    className="h-9 px-2 w-auto"
                    value={batchStatus}
                    onChange={(e) => setBatchStatus(e.target.value)}
                    data-testid="media-batch-status"
                  >
                    <option value="ready">Ready</option>
                    <option value="draft">Draft</option>
                    <option value="scheduled">Scheduled</option>
                    <option value="published">Published</option>
                    <option value="failed">Failed</option>
                  </Select>
                  <Button size="sm" variant="outline" onClick={() => runBatch({ ids: selectedIds, action: 'status', publishingStatus: batchStatus }, 'Updated status')}>
                    Apply status
                  </Button>
                  <Input
                    className="w-auto min-w-[180px] h-9"
                    placeholder="Tags (comma separated)"
                    value={batchTags}
                    onChange={(e) => setBatchTags(e.target.value)}
                  />
                  <Button size="sm" variant="outline" onClick={() => runBatch({ ids: selectedIds, action: 'tags', tags: batchTags }, 'Updated tags')}>
                    <Tag className="h-3.5 w-3.5" />Apply tags
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => {
                      if (!confirm(batchDeleteFromDisk ? `Delete ${selectedIds.length} file(s) from SuperReel and from your disk? You cannot undo it.` : `Remove ${selectedIds.length} file(s) from SuperReel? They stay on your disk.`)) return
                      void runBatch({ ids: selectedIds, action: 'delete', deleteFromDisk: batchDeleteFromDisk }, 'Deleted')
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />Delete selected
                  </Button>
                </div>
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input type="checkbox" checked={batchDeleteFromDisk} onChange={(e) => setBatchDeleteFromDisk(e.target.checked)} />
                  Also delete files from disk
                </label>
              </div>
            )}

            <div
              data-testid="media-dropzone"
              onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDrop}
              className={cn(
                'rounded-lg border border-dashed px-4 py-3 text-center text-xs transition-colors',
                dragOver ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground'
              )}
            >
              Drop image/video files here to upload into {selectedFolder ? selectedFolder.folderName : 'All media'}
            </div>

            {loading && <p className="text-sm text-muted-foreground">Loading media...</p>}

            {!loading && visibleFiles.length === 0 && (
              <div data-testid="media-empty">
                <EmptyState
                  title="No media indexed"
                  description="Scan a folder, import files, or drop files above. Everything stays local until you choose a publishing workflow."
                  action={<Button onClick={() => fileInputRef.current?.click()}><Upload className="h-4 w-4" />Upload files</Button>}
                />
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
              {visibleFiles.map((f) => {
                const isSelected = selectedIds.includes(f.id)
                const isPreview = previewId === f.id
                return (
                  <div
                    key={f.id}
                    data-testid="media-file"
                    className={cn(
                      'rounded-lg border p-3 flex gap-3 cursor-pointer transition-colors',
                      isSelected ? 'border-primary bg-primary/5' : 'bg-background/30 hover:bg-accent/40',
                      isPreview && 'ring-1 ring-primary/40'
                    )}
                    onClick={() => setPreviewId(f.id)}
                  >
                    <input
                      type="checkbox"
                      aria-label={`Select ${f.filename}`}
                      checked={isSelected}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => toggleSelected(f.id)}
                      className="mt-1 h-4 w-4 shrink-0"
                    />
                    <div className="h-16 w-16 rounded-md bg-muted flex items-center justify-center overflow-hidden shrink-0">
                      {f.mediaType === 'image' ? (
                        <img src={api.mediaFileContentUrl(f.id)} alt={f.filename} className="h-full w-full object-cover" />
                      ) : f.mediaType === 'video' ? (
                        <Film className="h-6 w-6 text-muted-foreground" />
                      ) : (
                        <File className="h-6 w-6 text-muted-foreground" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium truncate text-foreground" title={f.filename}>{f.filename}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">{f.mediaType} · {formatBytes(f.fileSize)}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <Badge tone={statusTone(f.publishingStatus)}>{f.publishingStatus}</Badge>
                        <span className="text-[11px] text-muted-foreground truncate">{f.folder?.folderName}</span>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>

            {selectedFile && (
              <div className="rounded-lg border bg-background/40 p-4 space-y-4" data-testid="media-file-edit-panel">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium truncate">Edit media details</p>
                    <p className="text-xs text-muted-foreground truncate">{selectedFile.filePath}</p>
                  </div>
                  <Button size="icon" variant="ghost" title="Close details" onClick={() => setPreviewId('')}><X className="h-4 w-4" /></Button>
                </div>
                <div className="grid gap-4 md:grid-cols-[180px_1fr]">
                  <div className="rounded-lg border bg-muted/30 flex items-center justify-center overflow-hidden min-h-[140px]">
                    {selectedFile.mediaType === 'image' ? (
                      <img src={api.mediaFileContentUrl(selectedFile.id)} alt={selectedFile.filename} className="max-h-[220px] w-full object-contain" />
                    ) : selectedFile.mediaType === 'video' ? (
                      <video src={api.mediaFileContentUrl(selectedFile.id)} controls className="max-h-[220px] w-full" />
                    ) : (
                      <File className="h-8 w-8 text-muted-foreground" />
                    )}
                  </div>
                  <div className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Input
                        placeholder="Filename"
                        value={edit.filename}
                        onChange={(e) => setEdit({ ...edit, filename: e.target.value })}
                      />
                      <Select
                        className="w-auto"
                        value={edit.publishingStatus}
                        onChange={(e) => setEdit({ ...edit, publishingStatus: e.target.value })}
                        data-testid="media-edit-status"
                      >
                        <option value="ready">Ready</option>
                        <option value="draft">Draft</option>
                        <option value="scheduled">Scheduled</option>
                        <option value="published">Published</option>
                        <option value="failed">Failed</option>
                      </Select>
                    </div>
                    <Input
                      placeholder="Description"
                      value={edit.description}
                      onChange={(e) => setEdit({ ...edit, description: e.target.value })}
                    />
                    <Input
                      placeholder="Tags (comma separated)"
                      value={edit.tags}
                      onChange={(e) => setEdit({ ...edit, tags: e.target.value })}
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <Button onClick={saveEdit} disabled={busy === `edit-${selectedFile.id}`}>
                        <Check className="h-4 w-4" />Save changes
                      </Button>
                      <Button variant="destructive" onClick={removeSelectedFile} disabled={busy === `delete-${selectedFile.id}`}>
                        <Trash2 className="h-4 w-4" />Delete record
                      </Button>
                      <label className="flex items-center gap-2 text-xs text-muted-foreground">
                        <input type="checkbox" checked={deleteFromDisk} onChange={(e) => setDeleteFromDisk(e.target.checked)} />
                        Also delete from disk
                      </label>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
