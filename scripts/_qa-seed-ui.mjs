import fs from 'node:fs/promises'
import path from 'node:path'

const BASE = process.env.SUPERREEL_API || 'http://127.0.0.1:4310'
const api = async (endpoint, init) => {
  const res = await fetch(`${BASE}${endpoint}`, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || !body.ok) throw new Error(body.error || `HTTP ${res.status}`)
  return body.data ?? body
}

const created = await api('/api/accounts', {
  method: 'POST',
  body: JSON.stringify({ accountName: `Phase 6 UI QA ${Date.now()}` })
})
const login = await api(`/api/auth/meta/login?accountId=${encodeURIComponent(created.id)}`)
const cb = await fetch(`${BASE}/api/auth/meta/callback?code=mock_code&state=${encodeURIComponent(login.state)}`, { redirect: 'manual' })
if (!cb.ok) throw new Error(`Mock OAuth callback failed: ${cb.status}`)
const account = await api(`/api/accounts/${created.id}`)
const pages = account.pages || []
if (pages.length < 2) throw new Error('Mock OAuth did not create at least 2 Pages')

const folder = await api('/api/media/folders', {
  method: 'POST',
  body: JSON.stringify({ folderName: `Phase 6 UI QA Media ${Date.now()}` })
})
const tmp = path.join(process.cwd(), 'artifacts', 'phase6-ui-seed')
await fs.mkdir(tmp, { recursive: true })
const imagePath = path.join(tmp, 'phase6-ui.png')
await fs.writeFile(imagePath, Buffer.concat([
  Buffer.from('89504E470D0A1A0A0000000D49484452', 'hex'),
  Buffer.from(String(Date.now()))
]))
const imported = await api('/api/media/import', {
  method: 'POST',
  body: JSON.stringify({ filePaths: [imagePath], folderId: folder.id })
})
const image = (imported.files || [])[0]
if (!image) throw new Error('Media import did not return a file')

console.log(JSON.stringify({
  accountId: account.id,
  pages: pages.map((p) => ({ id: p.id, pageName: p.pageName })),
  mediaId: image.id
}, null, 2))
