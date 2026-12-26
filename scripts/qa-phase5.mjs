import 'dotenv/config'
import fs from 'node:fs/promises'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'

const BASE = process.env.SUPERREEL_API || 'http://127.0.0.1:4310'
const results = []
const prisma = new PrismaClient()
const tmp = path.join(process.cwd(), 'artifacts', 'phase5-qa')
const created = { jobIds: [], mediaIds: [], folderId: null }

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}
async function api(endpoint, init) {
  const res = await fetch(`${BASE}${endpoint}`, { headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) }, ...init })
  const body = await res.json().catch(() => ({ ok: false, error: 'Invalid JSON' }))
  if (!res.ok || !body.ok) throw new Error(body.error || `HTTP ${res.status}`)
  return body.data ?? body
}
async function apiRaw(endpoint, init) {
  const res = await fetch(`${BASE}${endpoint}`, { headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) }, ...init })
  const body = await res.json().catch(() => ({}))
  return { res, body }
}
async function exists(p) { try { await fs.access(p); return true } catch { return false } }

try {
  await fs.mkdir(tmp, { recursive: true })
  const caps = await api('/api/publishing/capabilities')
  check('Capabilities endpoint reports reels supported', caps?.reels?.supported === true, caps?.reels?.endpoint)
  check('Capabilities endpoint reports pictures supported', caps?.pictures?.supported === true, caps?.pictures?.endpoint)
  check('Story capability is explicitly manual/unsupported', caps?.stories?.supported === false && /manual/i.test(caps?.stories?.reason || ''), caps?.stories?.status)

  let account = await prisma.facebookAccount.findFirst({ where: { connectionStatus: 'connected' }, orderBy: { createdAt: 'desc' } })
  if (!account) {
    const created = await api('/api/accounts', { method: 'POST', body: JSON.stringify({ accountName: `Phase5 QA ${Date.now()}` }) })
    const login = await api(`/api/auth/meta/login?accountId=${encodeURIComponent(created.id)}`)
    await fetch(`${BASE}/api/auth/meta/callback?code=mock_code&state=${encodeURIComponent(login.state)}`, { redirect: 'manual' })
    account = await prisma.facebookAccount.findUnique({ where: { id: created.id } })
  }
  if (!account) throw new Error('No connected Facebook account available for Phase 5 QA.')
  let pages = await prisma.facebookPage.findMany({ where: { accountId: account.id }, orderBy: { createdAt: 'asc' } })
  if (pages.length < 2) {
    await api(`/api/accounts/${account.id}/sync`, { method: 'POST' })
    pages = await prisma.facebookPage.findMany({ where: { accountId: account.id }, orderBy: { createdAt: 'asc' } })
  }
  check('At least 2 mock pages available for multi-page tests', pages.length >= 2, `count=${pages.length}`)
  const pageA = pages[0]
  let failPage = pages.find((p) => p.pageId === 'mock_page_fail')
  const validPageToken = pageA.encryptedPageToken || pages.find((p)=>p.encryptedPageToken)?.encryptedPageToken
  if (!validPageToken) throw new Error('No encrypted Page token available for QA. Run qa:phase2 first.')
  if (!failPage) {
    failPage = await prisma.facebookPage.create({ data: { accountId: account.id, pageId: 'mock_page_fail', pageName: 'QA Page Fail', category: 'Test', profilePictureUrl: null, encryptedPageToken: validPageToken, connectionStatus: 'connected' } })
    pages = await prisma.facebookPage.findMany({ where: { accountId: account.id }, orderBy: { createdAt: 'asc' } })
  }
  const pageB = pages.find((p) => p.id !== pageA.id && p.id !== failPage.id) || pageA

  const folder = await api('/api/media/folders', { method: 'POST', body: JSON.stringify({ folderName: `Phase 5 QA ${Date.now()}` }) })
  created.folderId = folder.id
  const videoPath = path.join(tmp, 'qa-reel.mp4')
  const img1Path = path.join(tmp, 'qa-photo-1.png')
  const img2Path = path.join(tmp, 'qa-photo-2.jpg')
  const badImgPath = path.join(tmp, 'qa-bad.png')
  const nonce = String(Date.now()) + Math.random().toString(16).slice(2)
  await fs.writeFile(videoPath, Buffer.concat([Buffer.from('fake-mp4-content-for-mock-upload-'), Buffer.from(nonce)]))
  await fs.writeFile(img1Path, Buffer.concat([Buffer.from('89504E470D0A1A0A0000000D49484452', 'hex'), Buffer.from(nonce)])) // png header bytes + nonce
  await fs.writeFile(img2Path, Buffer.concat([Buffer.from([0xff,0xd8,0xff,0xe0,0x00,0x10,0x4a,0x46,0x49,0x46]), Buffer.from(nonce)]))
  await fs.writeFile(badImgPath, Buffer.concat([Buffer.from('not-a-real-image-'), Buffer.from(nonce)]))
  const imported = await api('/api/media/import', { method: 'POST', body: JSON.stringify({ filePaths: [videoPath, img1Path, img2Path, badImgPath], folderId: folder.id }) })
  const video = (imported.files || []).find((f) => f.mediaType === 'video')
  const images = (imported.files || []).filter((f) => f.mediaType === 'image')
  created.mediaIds.push(...(imported.files || []).map((f) => f.id))
  check('Test media imported (1 video + images)', !!video && images.length >= 2, `video=${!!video} images=${images.length}`)

  // Validation / safety
  const missingConfirm = await apiRaw(`/api/publishing/jobs`, { method: 'POST', body: JSON.stringify({ accountId: account.id, pageIds: [pageA.id], contentType: 'reel', mediaIds: [video.id], caption: `QA reel ${Date.now()}` }) })
  // Creating a job is allowed (draft/ready) but publishing requires confirm endpoint. ensure create works.
  check('Create reel job returns job record', missingConfirm.body?.ok === true && missingConfirm.body?.data?.contentType === 'reel', missingConfirm.body?.error || missingConfirm.body?.data?.status)
  const reelJob = missingConfirm.body?.data
  if (reelJob?.id) created.jobIds.push(reelJob.id)

  const noConfirmPublish = reelJob?.id ? await apiRaw(`/api/publishing/jobs/${reelJob.id}/publish`, { method: 'POST', body: JSON.stringify({ confirm: false }) }) : { res: { status: 0 }, body: { error: 'No job created' } }
  check('Publish endpoint rejects missing confirmation', noConfirmPublish.res.status === 400, noConfirmPublish.body?.error)

  // Reel success (multi-page)
  if (!reelJob?.id) throw new Error('Cannot continue Phase 5 QA: reel job was not created')
  const reelPublish = await api('/api/publishing/jobs/' + reelJob.id + '/publish', { method: 'POST', body: JSON.stringify({ confirm: true }) })
  check('Reel publish completes with per-page success', reelPublish.status === 'Published' && reelPublish.items.every((i) => i.status === 'Published'), `status=${reelPublish.status}`)
  check('Reel publish stores post URLs/IDs', reelPublish.items.every((i) => i.postUrl && i.platformPostId), reelPublish.items.map((i)=>i.postUrl).join(' | '))

  // Duplicate prevention
  const dup = await apiRaw('/api/publishing/jobs', { method: 'POST', body: JSON.stringify({ accountId: account.id, pageIds: [pageA.id], contentType: 'reel', mediaIds: [video.id], caption: reelJob.caption || '', mode: 'ready' }) })
  check('Duplicate recent reel job is blocked', dup.res.status >= 400 && /duplicate/i.test(dup.body?.error || ''), dup.body?.error)

  // Picture single success
  const picJob = await api('/api/publishing/jobs', { method: 'POST', body: JSON.stringify({ accountId: account.id, pageIds: [pageA.id], contentType: 'picture', mediaIds: [images[0].id], caption: `QA picture ${Date.now()}`, hashtags: '#qa #superreel', mode: 'ready' }) })
  created.jobIds.push(picJob.id)
  const picPublished = await api(`/api/publishing/jobs/${picJob.id}/publish`, { method: 'POST', body: JSON.stringify({ confirm: true }) })
  check('Single picture publish succeeds', picPublished.status === 'Published' && picPublished.items[0].status === 'Published', picPublished.items[0]?.errorMessage)

  // Multi-image success
  const multiJob = await api('/api/publishing/jobs', { method: 'POST', body: JSON.stringify({ accountId: account.id, pageIds: [pageA.id], contentType: 'picture', mediaIds: images.slice(0,2).map((i)=>i.id), caption: `QA multi-image ${Date.now()}`, mode: 'ready' }) })
  created.jobIds.push(multiJob.id)
  const multiPublished = await api(`/api/publishing/jobs/${multiJob.id}/publish`, { method: 'POST', body: JSON.stringify({ confirm: true }) })
  check('Multi-image picture publish succeeds', multiPublished.status === 'Published', multiPublished.items[0]?.errorMessage)

  // Partial failure / per-page results
  const partialJob = await api('/api/publishing/jobs', { method: 'POST', body: JSON.stringify({ accountId: account.id, pageIds: [pageA.id, failPage.id], contentType: 'picture', mediaIds: [images[0].id], caption: `QA partial failure ${Date.now()}`, mode: 'ready' }) })
  created.jobIds.push(partialJob.id)
  const partial = await api(`/api/publishing/jobs/${partialJob.id}/publish`, { method: 'POST', body: JSON.stringify({ confirm: true }) })
  const partialStatuses = partial.items.map((i)=>i.status).sort().join(',')
  check('Partial failure records per-page success and failure', partialStatuses.includes('Failed') && partialStatuses.includes('Published'), partialStatuses)

  // Retry failed only
  const retry = await api(`/api/publishing/jobs/${partialJob.id}/retry`, { method: 'POST', body: JSON.stringify({ confirm: true }) })
  const retriedFailedStill = retry.items.find((i)=>i.page?.pageId === 'mock_page_fail')?.status
  check('Retry keeps real failure state for failing page', retriedFailedStill === 'Failed', `failPage=${retriedFailedStill}`)

  // Invalid/unsupported media
  const badMedia = await prisma.mediaFile.findFirst({ where: { filename: 'qa-bad.png', folderId: folder.id } })
  if (badMedia) {
    const badJob = await api('/api/publishing/jobs', { method: 'POST', body: JSON.stringify({ accountId: account.id, pageIds: [pageA.id], contentType: 'picture', mediaIds: [badMedia.id], caption: `[INVALID_MEDIA] bad image ${Date.now()}`, mode: 'ready' }) })
    created.jobIds.push(badJob.id)
    const badPublished = await api(`/api/publishing/jobs/${badJob.id}/publish`, { method: 'POST', body: JSON.stringify({ confirm: true }) })
    check('Invalid media is reported as failed (no fake success)', badPublished.items[0].status === 'Failed', badPublished.items[0].errorMessage)
  } else {
    check('Invalid media is reported as failed (no fake success)', false, 'bad media record missing')
  }

  // Expired token handling
  const prevToken = account.encryptedAccessToken
  const prevStatus = account.connectionStatus
  const prevExpiry = account.tokenExpiresAt
  const expJob = await api('/api/publishing/jobs', { method: 'POST', body: JSON.stringify({ accountId: account.id, pageIds: [pageA.id], contentType: 'reel', mediaIds: [video.id], caption: `expired test ${Date.now()}`, mode: 'ready' }) })
  created.jobIds.push(expJob.id)
  await prisma.facebookAccount.update({ where: { id: account.id }, data: { tokenExpiresAt: new Date(Date.now() - 60_000), connectionStatus: 'expired' } })
  const expired = await apiRaw(`/api/publishing/jobs/${expJob.id}/publish`, { method: 'POST', body: JSON.stringify({ confirm: true }) })
  check('Expired/disconnected account is blocked before publish', expired.res.status >= 400 && /connect|expired/i.test(expired.body?.error || ''), expired.body?.error)
  await prisma.facebookAccount.update({ where: { id: account.id }, data: { tokenExpiresAt: prevExpiry || new Date(Date.now() + 24*3600*1000), connectionStatus: prevStatus || 'connected', encryptedAccessToken: prevToken } })

  // Story manual workflow
  const storyJob = await api('/api/publishing/jobs', { method: 'POST', body: JSON.stringify({ accountId: account.id, pageIds: [pageA.id], contentType: 'story', mediaIds: [images[0].id], caption: `Story manual workflow ${Date.now()}`, mode: 'ready' }) })
  created.jobIds.push(storyJob.id)
  check('Story job is marked Requires Manual Action', storyJob.status === 'Requires Manual Action', storyJob.status)
  const storyPublish = await apiRaw(`/api/publishing/jobs/${storyJob.id}/publish`, { method: 'POST', body: JSON.stringify({ confirm: true }) })
  check('Story publish API refuses fake publish', storyPublish.res.status >= 400 && /manual/i.test(storyPublish.body?.error || ''), storyPublish.body?.error)
  const storyManual = await api(`/api/publishing/jobs/${storyJob.id}/mark-manual-complete`, { method: 'POST', body: JSON.stringify({ note: 'Manual completion recorded in QA' }) })
  check('Story can be marked manually complete with explicit note', storyManual.status === 'Manual Completed' || storyManual.status === 'manual_completed', storyManual.status)

  // History + filters
  const history = await api('/api/history?contentType=picture&status=failed')
  check('History endpoint returns filtered real records', Array.isArray(history) && history.some((h) => h.contentType === 'picture' && h.status === 'failed'), `count=${history.length}`)
  const historySearch = await api('/api/history?q=QA%20partial%20failure')
  check('History search finds expected record', historySearch.some((h) => (h.caption || '').includes('QA partial failure')))

  // Upload failure case
  const uploadFailJob = await api('/api/publishing/jobs', { method: 'POST', body: JSON.stringify({ accountId: account.id, pageIds: [pageA.id], contentType: 'reel', mediaIds: [video.id], caption: `[FAIL_UPLOAD] should fail upload ${Date.now()}`, mode: 'ready' }) })
  created.jobIds.push(uploadFailJob.id)
  const uploadFail = await api(`/api/publishing/jobs/${uploadFailJob.id}/publish`, { method: 'POST', body: JSON.stringify({ confirm: true }) })
  check('Upload failure is recorded as failed', uploadFail.items[0].status === 'Failed' && !!uploadFail.items[0].errorMessage, `${uploadFail.items[0].status} :: ${uploadFail.items[0].errorMessage}`)

} catch (e) {
  check('QA script execution', false, e.message)
} finally {
  await prisma.$disconnect().catch(() => {})
  const failed = results.filter((r) => !r.ok)
  console.log(`
Phase 5 QA summary: ${results.length - failed.length}/${results.length} passed`)
  if (failed.length) {
    console.log('Failures:')
    for (const f of failed) console.log(`- ${f.name}: ${f.detail}`)
    process.exit(1)
  }
}
