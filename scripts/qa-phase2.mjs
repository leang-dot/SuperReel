import 'dotenv/config'
import { PrismaClient } from '@prisma/client'

const BASE = process.env.SUPERREEL_API || 'http://127.0.0.1:4310'
const results = []
const prisma = new PrismaClient()
let accountId = ''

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

try {
  const status = await api('/api/auth/meta/status')
  check('meta credentials detected in mock run', status.configured === true, status.message)

  const name = `Meta QA ${Date.now()}`
  const created = await api('/api/accounts', { method: 'POST', body: JSON.stringify({ accountName: name }) })
  accountId = created.id

  const login = await api(`/api/auth/meta/login?accountId=${encodeURIComponent(accountId)}`)
  const authUrl = new URL(login.url)
  const expectedAppId = process.env.META_APP_ID || 'test_app_id'
  check('OAuth URL generated', authUrl.searchParams.get('client_id') === expectedAppId && authUrl.searchParams.get('state') === login.state)
  check('OAuth URL requests Page scopes', (authUrl.searchParams.get('scope') || '').includes('pages_manage_posts'))

  const callback = await fetch(`${BASE}/api/auth/meta/callback?code=mock_code&state=${encodeURIComponent(login.state)}`, {
    redirect: 'manual'
  })
  const callbackHtml = await callback.text()
  check('OAuth callback completes', callback.ok && callbackHtml.includes('Connection complete'), `HTTP ${callback.status}`)

  const reused = await fetch(`${BASE}/api/auth/meta/callback?code=mock_code&state=${encodeURIComponent(login.state)}`, {
    redirect: 'manual'
  })
  check('OAuth state cannot be reused', !reused.ok)

  const account = await api(`/api/accounts/${accountId}`)
  check('account marked connected', account.connectionStatus === 'connected')
  check('token expiry stored', Boolean(account.tokenExpiresAt && new Date(account.tokenExpiresAt).getTime() > Date.now()))
  check('scopes stored', (() => {
    try { return JSON.parse(account.scopes || '[]').includes('pages_manage_posts') } catch { return false }
  })())

  const pages = account.pages || []
  check('authorized Pages synchronized', pages.length >= 2, pages.map((p) => p.pageName).join(', '))
  check('Page profile metadata stored', pages.some((p) => p.profilePictureUrl))

  const perms = await api(`/api/accounts/${accountId}/permissions`)
  check('permission status complete', perms.isComplete === true && perms.missing.length === 0)

  const rawAccount = await prisma.facebookAccount.findUnique({ where: { id: accountId } })
  const rawPages = await prisma.facebookPage.findMany({ where: { accountId } })
  check('user token encrypted at rest', rawAccount?.encryptedAccessToken?.startsWith('v1.') && !rawAccount.encryptedAccessToken.includes('mock_long_lived_token'))
  check('Page tokens encrypted at rest', rawPages.length >= 2 && rawPages.every((p) => p.encryptedPageToken?.startsWith('v1.') && !p.encryptedPageToken.includes('mock_page_token')))

  const accountsApi = await api('/api/accounts')
  const pagesApi = await api(`/api/pages?accountId=${encodeURIComponent(accountId)}`)
  const apiText = JSON.stringify([accountsApi, pagesApi])
  check('no tokens exposed in API responses', !/mock_long_lived_token|mock_page_token/.test(apiText))

  const selected = await api('/api/selection/pages', {
    method: 'POST',
    body: JSON.stringify({ pageIds: pages.map((p) => p.id) })
  })
  check('multi-Page selection persisted', selected.length === pages.length, 'count=' + selected.length)
  const selectedRead = await api('/api/selection/pages')
  check('multi-Page selection read back', selectedRead.length === pages.length, 'count=' + selectedRead.length)

  const sync = await api(`/api/accounts/${accountId}/sync`, { method: 'POST' })
  check('Page refresh succeeds', sync.count === pages.length, 'count=' + sync.count)

  await api(`/api/accounts/${accountId}/disconnect`, { method: 'POST' })
  const disconnected = await api(`/api/accounts/${accountId}`)
  const afterPages = await api(`/api/pages?accountId=${encodeURIComponent(accountId)}`)
  check('disconnect clears account authorization', disconnected.connectionStatus === 'disconnected' && !disconnected.tokenExpiresAt)
  check('disconnect clears Page authorization', afterPages.every((p) => p.connectionStatus === 'disconnected'))
} catch (err) {
  check('Phase 2 QA run', false, err?.message || String(err))
} finally {
  if (accountId) {
    try { await api(`/api/accounts/${accountId}`, { method: 'DELETE' }) } catch {}
  }
  await prisma.$disconnect()
}

const failed = results.filter((r) => !r.ok)
console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`)
if (failed.length) process.exit(1)
