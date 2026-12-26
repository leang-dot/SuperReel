import 'dotenv/config'
import fs from 'node:fs/promises'
import { PrismaClient } from '@prisma/client'

const BASE = process.env.SUPERREEL_API || 'http://127.0.0.1:4310'
const results = []
const prisma = new PrismaClient()
const accountIds = []
const sessionIds = []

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

async function cleanSessions() {
  const sessions = await api('/api/browser/sessions')
  for (const session of sessions) {
    sessionIds.push(session.id)
    try {
      await api(`/api/browser/sessions/${session.id}`, { method: 'DELETE' })
    } catch {}
  }
}

try {
  const health = await api('/api/health')
  check('backend health', Boolean(health.ok || health.time), health.time || '')

  await cleanSessions()
  const cleaned = await api('/api/browser/sessions')
  check('existing browser sessions closed', cleaned.every((s) => s.status === 'closed'))

  const accountA = await api('/api/accounts', {
    method: 'POST',
    body: JSON.stringify({ accountName: `Browser QA A ${Date.now()}` })
  })
  const accountB = await api('/api/accounts', {
    method: 'POST',
    body: JSON.stringify({ accountName: `Browser QA B ${Date.now()}` })
  })
  accountIds.push(accountA.id, accountB.id)

  const sessionA = await api('/api/browser/sessions', {
    method: 'POST',
    body: JSON.stringify({ sessionName: 'QA Session A', accountId: accountA.id })
  })
  const sessionB = await api('/api/browser/sessions', {
    method: 'POST',
    body: JSON.stringify({ sessionName: 'QA Session B' })
  })
  sessionIds.push(sessionA.id, sessionB.id)

  check('linked session created', sessionA.status === 'running' && sessionA.inMemory === true && sessionA.accountId === accountA.id)
  check('unlinked session created', sessionB.status === 'running' && sessionB.inMemory === true && sessionB.accountId === null)
  check('sessions use isolated profiles', sessionA.profilePath !== sessionB.profilePath, `${sessionA.profilePath} | ${sessionB.profilePath}`)

  const statsA = await fs.stat(sessionA.profilePath)
  const statsB = await fs.stat(sessionB.profilePath)
  check('profile directories exist', statsA.isDirectory() && statsB.isDirectory())

  const tab1 = await api(`/api/browser/sessions/${sessionA.id}/tabs`, {
    method: 'POST',
    body: JSON.stringify({
      tabName: 'QA Tab 1',
      url: 'http://127.0.0.1:4310/api/health',
      pageRef: 'qa-page-ref'
    })
  })
  const tab2 = await api(`/api/browser/sessions/${sessionA.id}/tabs`, {
    method: 'POST',
    body: JSON.stringify({
      tabName: 'QA Tab 2',
      url: 'http://127.0.0.1:4310/api/dashboard/stats?qa=1'
    })
  })
  check('tab opens with status open', tab1.status === 'open' && tab1.url === 'http://127.0.0.1:4310/api/health')
  check('tab stores optional Page reference', tab1.pageRef === 'qa-page-ref')

  let sessionsNow = await api('/api/browser/sessions')
  let liveA = sessionsNow.find((s) => s.id === sessionA.id)
  check('multiple tabs grouped in session', liveA.tabs.length === 2, liveA.tabs.map((t) => t.tabName).join(', '))
  check('one active tab per session', liveA.tabs.filter((t) => t.active).length === 1)
  const tabOrders = liveA.tabs.map((t) => t.order).sort((a, b) => a - b)
  check('tab order is preserved', tabOrders[0] === 0 && tabOrders[1] === 1, tabOrders.join(', '))

  await api(`/api/browser/tabs/${tab1.id}/switch`, { method: 'POST' })
  sessionsNow = await api('/api/browser/sessions')
  liveA = sessionsNow.find((s) => s.id === sessionA.id)
  check('switch tab sets active tab', liveA.tabs.find((t) => t.id === tab1.id)?.active === true && liveA.tabs.find((t) => t.id === tab2.id)?.active === false)

  await api(`/api/browser/tabs/${tab1.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ tabName: 'QA Tab 1 renamed' })
  })
  sessionsNow = await api('/api/browser/sessions')
  check('rename tab persists', sessionsNow.find((s) => s.id === sessionA.id).tabs.some((t) => t.tabName === 'QA Tab 1 renamed'))

  await api(`/api/browser/tabs/${tab1.id}/refresh`, { method: 'POST' })
  sessionsNow = await api('/api/browser/sessions')
  check('refresh tab restores open status', sessionsNow.find((s) => s.id === sessionA.id).tabs.find((t) => t.id === tab1.id)?.status === 'open')

  const scrollOnce = await api(`/api/browser/tabs/${tab1.id}/scroll`, {
    method: 'POST',
    body: JSON.stringify({ action: 'once', direction: 'down', amount: 600 })
  })
  check('single scroll action responds', scrollOnce.scrolling === false && scrollOnce.paused === false)

  await api(`/api/browser/tabs/${tab1.id}/scroll`, {
    method: 'POST',
    body: JSON.stringify({ action: 'start', direction: 'down', amount: 600 })
  })
  let browserState = await api('/api/browser/state')
  check('auto scroll starts', browserState.scrolling.includes(tab1.id))

  await api(`/api/browser/tabs/${tab1.id}/scroll`, {
    method: 'POST',
    body: JSON.stringify({ action: 'pause' })
  })
  browserState = await api('/api/browser/state')
  check('auto scroll pauses', !browserState.scrolling.includes(tab1.id) && browserState.paused.includes(tab1.id))

  await api(`/api/browser/tabs/${tab1.id}/scroll`, {
    method: 'POST',
    body: JSON.stringify({ action: 'resume' })
  })
  browserState = await api('/api/browser/state')
  check('auto scroll resumes', browserState.scrolling.includes(tab1.id) && !browserState.paused.includes(tab1.id))

  await api(`/api/browser/tabs/${tab1.id}/scroll`, {
    method: 'POST',
    body: JSON.stringify({ action: 'stop' })
  })
  browserState = await api('/api/browser/state')
  check('auto scroll stops', !browserState.scrolling.includes(tab1.id) && !browserState.paused.includes(tab1.id))

  const tabB = await api(`/api/browser/sessions/${sessionB.id}/tabs`, {
    method: 'POST',
    body: JSON.stringify({ tabName: 'QA Tab B', url: 'http://127.0.0.1:4310/api/health?session=b' })
  })
  sessionsNow = await api('/api/browser/sessions')
  const liveB = sessionsNow.find((s) => s.id === sessionB.id)
  check('sessions remain independent', liveB.tabs.length === 1 && liveB.tabs[0].active === true && liveB.tabs[0].id === tabB.id)

  const invalid = await raw(`/api/browser/sessions/${sessionA.id}/tabs`, {
    method: 'POST',
    body: JSON.stringify({ tabName: 'Blocked', url: 'file:///C:/Windows/win.ini' })
  })
  check('non-http URL is rejected', invalid.res.status === 400 && invalid.body.ok !== true, `HTTP ${invalid.res.status}: ${invalid.body.error || ''}`)

  await api(`/api/browser/tabs/${tab1.id}/scroll`, {
    method: 'POST',
    body: JSON.stringify({ action: 'start', direction: 'up', amount: 400 })
  })
  const stopped = await api('/api/browser/stop-all', { method: 'POST' })
  browserState = await api('/api/browser/state')
  check('stop all clears scroll loops', stopped.stoppedScrolls >= 1 && browserState.scrolling.length === 0 && browserState.paused.length === 0)

  await api(`/api/browser/tabs/${tab1.id}`, { method: 'DELETE' })
  sessionsNow = await api('/api/browser/sessions')
  liveA = sessionsNow.find((s) => s.id === sessionA.id)
  check('close tab marks it closed', liveA.tabs.find((t) => t.id === tab1.id)?.status === 'closed')
  check('another tab becomes active after close', liveA.tabs.find((t) => t.id === tab2.id)?.active === true)

  await api(`/api/browser/sessions/${sessionA.id}`, { method: 'DELETE' })
  sessionsNow = await api('/api/browser/sessions')
  const closedA = sessionsNow.find((s) => s.id === sessionA.id)
  check('close session stops managed context', closedA.status === 'closed' && closedA.inMemory === false)
  check('session tabs closed with session', closedA.tabs.every((t) => t.status === 'closed' && t.active === false))

  const dbSessions = await prisma.browserSession.findMany({
    where: { id: { in: [sessionA.id, sessionB.id] } },
    include: { tabs: true }
  })
  const dbA = dbSessions.find((s) => s.id === sessionA.id)
  const dbB = dbSessions.find((s) => s.id === sessionB.id)
  check('session metadata persisted in SQLite', dbA?.accountId === accountA.id && dbB?.accountId === null && Boolean(dbA?.profilePath))
  check('tab metadata persisted in SQLite', dbA?.tabs.length === 2 && dbA.tabs.some((t) => t.pageRef === 'qa-page-ref'))
} catch (err) {
  check('Phase 3 QA run', false, err?.message || String(err))
} finally {
  try {
    await cleanSessions()
  } catch {}
  for (const id of accountIds) {
    try { await api(`/api/accounts/${id}`, { method: 'DELETE' }) } catch {}
  }
  await prisma.$disconnect()
}

const failed = results.filter((r) => !r.ok)
console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`)
if (failed.length) process.exit(1)
