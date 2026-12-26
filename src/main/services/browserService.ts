import fs from 'fs'
import path from 'path'
import { chromium, type BrowserContext, type Page } from 'playwright'
import { getDb } from '../db'
import { logAudit } from './auditService'
import { getRuntimePaths } from '../runtimePaths'

type ManagedSession = {
  context: BrowserContext
  tabs: Map<string, Page>
  activeTabId: string | null
  scrollLoops: Map<string, NodeJS.Timeout>
  scrollSettings: Map<string, { direction: 'up' | 'down'; amount: number; paused: boolean }>
}

type ScrollAction = 'once' | 'start' | 'pause' | 'resume' | 'stop'

const sessions = new Map<string, ManagedSession>()
const closingSessions = new Set<string>()

function profileRoot(): string {
  return getRuntimePaths().browserProfilesRoot
}

function chromePath(): string | undefined {
  if (process.env.SUPERREEL_BROWSER_BUNDLED === '1') return undefined
  const configured = process.env.CHROME_PATH
  if (configured && fs.existsSync(configured)) return configured
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe')
  ]
  return candidates.find((p) => p && fs.existsSync(p))
}

async function launchContext(userDataDir: string, opts?: { forceHeadless?: boolean; preferBundled?: boolean }): Promise<BrowserContext> {
  fs.mkdirSync(userDataDir, { recursive: true })
  const explicitChrome = process.env.CHROME_PATH
  const headlessEnv = process.env.SUPERREEL_BROWSER_HEADLESS === '1' || process.env.SUPERREEL_BROWSER_HEADLESS === 'true'
  const headless = opts?.forceHeadless === true ? true : headlessEnv
  const configured = explicitChrome && fs.existsSync(explicitChrome) ? explicitChrome : chromePath()
  const executablePath = opts?.preferBundled ? undefined : (explicitChrome && fs.existsSync(explicitChrome) ? explicitChrome : (headlessEnv ? configured : configured))
  const launch = async (useExecutable: string | undefined, useHeadless: boolean) => chromium.launchPersistentContext(userDataDir, {
    headless: useHeadless,
    ...(useExecutable ? { executablePath: useExecutable } : {}),
    viewport: null
  })
  try {
    return await launch(executablePath, headless)
  } catch (launchErr) {
    // Fallbacks for QA/headless or environments without a visible desktop.
    if (!headless) {
      try { return await launch(executablePath, true) } catch {}
      return await launch(undefined, true)
    }
    if (executablePath) return await launch(undefined, true)
    throw launchErr
  }
}

async function ensureManagedSession(sessionId: string): Promise<ManagedSession> {
  const existing = sessions.get(sessionId)
  if (existing && !(existing.context as any).isClosed?.()) return existing
  if (existing) sessions.delete(sessionId)

  const db = getDb()
  const row = await db.browserSession.findUnique({ where: { id: sessionId } })
  if (!row) throw new Error('Browser session not found')
  if (row.status === 'closed') throw new Error('Browser session is not running. Create or restart the session.')
  // status may be running/stopped/error but in-memory context was lost (restart/crash); relaunch same isolated profile.
  const userDataDir = row.profilePath || path.join(profileRoot(), row.id)

  const context = await launchContext(userDataDir)
  for (const p of context.pages()) {
    await p.close().catch(() => undefined)
  }
  const managed: ManagedSession = {
    context,
    tabs: new Map(),
    activeTabId: null,
    scrollLoops: new Map(),
    scrollSettings: new Map()
  }
  sessions.set(sessionId, managed)
  context.on('close', () => {
    const current = sessions.get(sessionId)
    if (current?.context === context) sessions.delete(sessionId)
    if (closingSessions.has(sessionId)) return
    db.browserSession.updateMany({ where: { id: sessionId, status: { not: 'closed' } }, data: { status: 'stopped' } }).catch(() => undefined)
    db.browserTab.updateMany({ where: { sessionId, status: { in: ['open', 'loading'] } }, data: { status: 'closed', active: false } }).catch(() => undefined)
  })
  await db.browserSession.update({ where: { id: sessionId }, data: { status: 'running', profilePath: userDataDir } }).catch(() => undefined)
  return managed
}

function inputError(message: string): Error & { status: number } {
  const err = new Error(message) as Error & { status: number }
  err.status = 400
  return err
}

function normalizeUrl(input: string): string {
  let url: URL
  try {
    url = new URL(input)
  } catch {
    throw inputError('Invalid URL. Provide a full http(s) URL.')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw inputError('Only http(s) URLs are allowed in the browser manager.')
  }
  return url.toString()
}

async function setActiveTab(sessionId: string, tabId: string | null): Promise<void> {
  const db = getDb()
  await db.$transaction([
    db.browserTab.updateMany({
      where: { sessionId },
      data: { active: false }
    }),
    ...(tabId
      ? [db.browserTab.update({ where: { id: tabId }, data: { active: true } })]
      : [])
  ])
  const managed = sessions.get(sessionId)
  if (managed) managed.activeTabId = tabId
}

export async function initializeBrowserService(): Promise<void> {
  const db = getDb()
  // Persistent browser contexts are not restored across app restarts.
  await db.browserSession.updateMany({
    where: { status: 'running' },
    data: { status: 'closed' }
  })
  await db.browserTab.updateMany({
    where: { status: { in: ['open', 'loading'] } },
    data: { status: 'closed', active: false }
  })
}

export async function listSessions() {
  const db = getDb()
  const rows = await db.browserSession.findMany({
    orderBy: { createdAt: 'desc' },
    include: {
      account: { select: { id: true, accountName: true } },
      tabs: { orderBy: [{ active: 'desc' }, { order: 'asc' }, { createdAt: 'asc' }] }
    }
  })
  return rows.map((row) => ({
    ...row,
    inMemory: sessions.has(row.id)
  }))
}

export async function createSession(params: { sessionName: string; accountId?: string | null }): Promise<any> {
  const db = getDb()
  const name = (params.sessionName || '').trim()
  if (!name) throw new Error('sessionName is required')

  if (params.accountId) {
    const account = await db.facebookAccount.findUnique({ where: { id: params.accountId }, select: { id: true } })
    if (!account) throw new Error('Account not found')
  }

  const placeholder = await db.browserSession.create({
    data: {
      sessionName: name,
      accountId: params.accountId || null,
      status: 'loading'
    }
  })

  try {
    const userDataDir = path.join(profileRoot(), placeholder.id)
    const context = await launchContext(userDataDir)

    for (const existing of context.pages()) {
      await existing.close().catch(() => undefined)
    }

    sessions.set(placeholder.id, {
      context,
      tabs: new Map(),
      activeTabId: null,
      scrollLoops: new Map(),
      scrollSettings: new Map()
    })

    context.on('close', () => {
      const current = sessions.get(placeholder.id)
      if (current?.context === context) sessions.delete(placeholder.id)
      if (closingSessions.has(placeholder.id)) return
      // Unexpected context close: mark stopped (recoverable) unless user explicitly closed it.
      db.browserSession.updateMany({ where: { id: placeholder.id, status: { not: 'closed' } }, data: { status: 'stopped' } }).catch(() => undefined)
      db.browserTab.updateMany({
        where: { sessionId: placeholder.id, status: { in: ['open', 'loading'] } },
        data: { status: 'closed', active: false }
      }).catch(() => undefined)
    })

    const session = await db.browserSession.update({
      where: { id: placeholder.id },
      data: { status: 'running', profilePath: userDataDir },
      include: { account: { select: { id: true, accountName: true } }, tabs: true }
    })

    await logAudit({
      accountId: params.accountId,
      action: 'browser.session_created',
      message: `Created browser session "${name}" with an isolated profile`
    })

    return { ...session, inMemory: true }
  } catch (err) {
    await db.browserSession.update({ where: { id: placeholder.id }, data: { status: 'error' } })
    throw err
  }
}

export async function openTab(params: {
  sessionId: string
  tabName: string
  url: string
  pageRef?: string | null
}): Promise<any> {
  const db = getDb()
  const managed = await ensureManagedSession(params.sessionId)

  const name = (params.tabName || '').trim() || 'New tab'
  const url = normalizeUrl(params.url)
  const last = await db.browserTab.findFirst({
    where: { sessionId: params.sessionId },
    orderBy: { order: 'desc' },
    select: { order: true }
  })

  const tab = await db.browserTab.create({
    data: {
      sessionId: params.sessionId,
      tabName: name,
      url,
      status: 'loading',
      active: true,
      order: (last?.order ?? -1) + 1,
      pageRef: params.pageRef || null
    }
  })

  await setActiveTab(params.sessionId, tab.id)

  try {
    let activeManaged = sessions.get(params.sessionId) || managed
    let page
    try {
      page = await activeManaged.context.newPage()
    } catch (e) {
      // Recover from dead/stale persistent context (e.g. browser crashed after launch / protocol error)
      try { await activeManaged.context.close().catch(() => undefined) } catch {}
      sessions.delete(params.sessionId)
      activeManaged = await ensureManagedSession(params.sessionId)
      try {
        page = await activeManaged.context.newPage()
      } catch (e2) {
        // Final fallback: relaunch same profile in headless mode (QA/headless environments) using system chrome first.
        try { await activeManaged.context.close().catch(() => undefined) } catch {}
        sessions.delete(params.sessionId)
        const db2 = getDb()
        const row = await db2.browserSession.findUnique({ where: { id: params.sessionId } })
        if (!row) throw e2
        const userDataDir = row.profilePath || path.join(profileRoot(), row.id)
        let context: BrowserContext
        try {
          context = await launchContext(userDataDir, { forceHeadless: true, preferBundled: false })
        } catch {
          context = await launchContext(userDataDir, { forceHeadless: true, preferBundled: true })
        }
        for (const p of context.pages()) { await p.close().catch(() => undefined) }
        const managed2: ManagedSession = { context, tabs: new Map(), activeTabId: null, scrollLoops: new Map(), scrollSettings: new Map() }
        sessions.set(params.sessionId, managed2)
        context.on('close', () => {
          const current = sessions.get(params.sessionId)
          if (current?.context === context) sessions.delete(params.sessionId)
          if (closingSessions.has(params.sessionId)) return
          db2.browserSession.updateMany({ where: { id: params.sessionId, status: { not: 'closed' } }, data: { status: 'stopped' } }).catch(() => undefined)
          db2.browserTab.updateMany({ where: { sessionId: params.sessionId, status: { in: ['open', 'loading'] } }, data: { status: 'closed', active: false } }).catch(() => undefined)
        })
        await db2.browserSession.update({ where: { id: params.sessionId }, data: { status: 'running', profilePath: userDataDir } }).catch(() => undefined)
        activeManaged = managed2
        page = await activeManaged.context.newPage()
      }
    }
    activeManaged.tabs.set(tab.id, page)

    page.on('domcontentloaded', () => {
      db.browserTab.update({ where: { id: tab.id }, data: { status: 'open' } }).catch(() => undefined)
    })
    page.on('crash', () => {
      db.browserTab.update({ where: { id: tab.id }, data: { status: 'error' } }).catch(() => undefined)
    })
    page.on('close', () => {
      activeManaged.tabs.delete(tab.id)
      clearScrollLoop(activeManaged, tab.id)
      db.browserTab.update({ where: { id: tab.id }, data: { status: 'closed', active: false } }).catch(() => undefined)
    })

    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 })
    await page.bringToFront()
    await setActiveTab(params.sessionId, tab.id)
    await db.browserTab.update({ where: { id: tab.id }, data: { status: 'open', active: true } })

    await logAudit({ action: 'browser.tab_opened', message: `Opened tab "${name}"`, metadata: { url, sessionId: params.sessionId } })
    return db.browserTab.findUnique({ where: { id: tab.id } })
  } catch (err) {
    await db.browserTab.update({ where: { id: tab.id }, data: { status: 'error' } })
    throw err
  }
}

function clearScrollLoop(managed: ManagedSession, tabId: string): void {
  const loop = managed.scrollLoops.get(tabId)
  if (loop) clearInterval(loop)
  managed.scrollLoops.delete(tabId)
}

export async function closeTab(tabId: string): Promise<void> {
  const db = getDb()
  const tab = await db.browserTab.findUnique({ where: { id: tabId } })
  if (!tab) return
  const managed = sessions.get(tab.sessionId)
  if (managed) {
    const page = managed.tabs.get(tabId)
    clearScrollLoop(managed, tabId)
    managed.scrollSettings.delete(tabId)
    if (page && !page.isClosed()) await page.close().catch(() => undefined)
    if (managed.activeTabId === tabId) {
      const next = [...managed.tabs.entries()].find(([id]) => id !== tabId && !managed.tabs.get(id)?.isClosed())
      managed.activeTabId = next?.[0] || null
      if (next?.[0]) await setActiveTab(tab.sessionId, next[0])
    }
  }
  await db.browserTab.update({ where: { id: tabId }, data: { status: 'closed', active: false } })
}

export async function refreshTab(tabId: string): Promise<void> {
  const db = getDb()
  const tab = await db.browserTab.findUnique({ where: { id: tabId } })
  if (!tab) throw new Error('Tab not found')
  const managed = await ensureManagedSession(tab.sessionId)
  let page = managed.tabs.get(tabId)
  if (!page || page.isClosed()) {
    page = await managed.context.newPage()
    managed.tabs.set(tabId, page)
    page.on('close', () => { managed.tabs.delete(tabId); clearScrollLoop(managed, tabId) })
    if (tab.url) { await page.goto(tab.url, { waitUntil: 'domcontentloaded', timeout: 30000 }); await db.browserTab.update({ where: { id: tabId }, data: { status: 'open' } }); return }
    throw new Error('Tab is not running')
  }

  await db.browserTab.update({ where: { id: tabId }, data: { status: 'loading' } })
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 })
  await db.browserTab.update({ where: { id: tabId }, data: { status: 'open' } })
}

export async function switchTab(tabId: string): Promise<void> {
  const db = getDb()
  const tab = await db.browserTab.findUnique({ where: { id: tabId } })
  if (!tab) throw new Error('Tab not found')
  const managed = await ensureManagedSession(tab.sessionId)
  let page = managed.tabs.get(tabId)
  if (!page || page.isClosed()) {
    page = await managed.context.newPage()
    managed.tabs.set(tabId, page)
    page.on('close', () => { managed.tabs.delete(tabId); clearScrollLoop(managed, tabId) })
    if (tab.url) await page.goto(tab.url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => undefined)
  }
  await page.bringToFront()
  await setActiveTab(tab.sessionId, tabId)
}

export async function renameTab(tabId: string, tabName: string): Promise<void> {
  const db = getDb()
  const name = (tabName || '').trim()
  if (!name) throw new Error('tabName is required')
  await db.browserTab.update({ where: { id: tabId }, data: { tabName: name } })
}

export async function scrollTab(
  tabId: string,
  action: ScrollAction,
  direction: 'up' | 'down' = 'down',
  amount = 600
): Promise<{ scrolling: boolean; paused: boolean }> {
  const db = getDb()
  const tab = await db.browserTab.findUnique({ where: { id: tabId } })
  if (!tab) throw new Error('Tab not found')
  const managed = await ensureManagedSession(tab.sessionId)
  let page = managed.tabs.get(tabId)
  if (!page || page.isClosed()) {
    // recover tab page after backend restart when context is reattached
    page = await managed.context.newPage()
    managed.tabs.set(tabId, page)
    page.on('close', () => { managed.tabs.delete(tabId); clearScrollLoop(managed, tabId) })
    if (tab.url) await page.goto(tab.url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => undefined)
  }

  const pixels = Math.max(100, Math.min(5000, Math.round(amount)))
  const wheel = () => page.mouse.wheel(0, direction === 'down' ? pixels : -pixels).catch(() => undefined)

  if (action === 'once') {
    await wheel()
    return { scrolling: false, paused: false }
  }

  if (!managed) throw new Error('Browser session is not running')

  if (action === 'start' || action === 'resume') {
    clearScrollLoop(managed, tabId)
    managed.scrollSettings.set(tabId, { direction, amount: pixels, paused: false })
    const interval = setInterval(() => {
      void page.mouse.wheel(0, direction === 'down' ? pixels : -pixels).catch(() => undefined)
    }, 1200)
    managed.scrollLoops.set(tabId, interval)
    return { scrolling: true, paused: false }
  }

  if (action === 'pause') {
    clearScrollLoop(managed, tabId)
    const setting = managed.scrollSettings.get(tabId)
    managed.scrollSettings.set(tabId, { ...(setting || {}), direction, amount: pixels, paused: true })
    return { scrolling: false, paused: true }
  }

  clearScrollLoop(managed, tabId)
  managed.scrollSettings.delete(tabId)
  return { scrolling: false, paused: false }
}

export function getBrowserState(): {
  scrolling: string[]
  paused: string[]
  sessions: number
} {
  const scrolling: string[] = []
  const paused: string[] = []
  for (const managed of sessions.values()) {
    for (const [tabId] of managed.scrollLoops) scrolling.push(tabId)
    for (const [tabId, setting] of managed.scrollSettings) {
      if (setting.paused) paused.push(tabId)
    }
  }
  return { scrolling, paused, sessions: sessions.size }
}

export async function stopAllBrowserActivity(): Promise<{ stoppedScrolls: number; stoppedPages: number }> {
  let stoppedScrolls = 0
  let stoppedPages = 0
  for (const managed of sessions.values()) {
    for (const tabId of [...managed.scrollLoops.keys()]) {
      clearScrollLoop(managed, tabId)
      managed.scrollSettings.delete(tabId)
      stoppedScrolls += 1
    }
    for (const page of managed.tabs.values()) {
      if (!page.isClosed()) {
        await page.evaluate(() => window.stop()).catch(() => undefined)
        stoppedPages += 1
      }
    }
  }
  await logAudit({ action: 'browser.stop_all', message: `Stopped ${stoppedScrolls} scroll loop(s) and ${stoppedPages} page load(s)` })
  return { stoppedScrolls, stoppedPages }
}

export async function closeSession(sessionId: string): Promise<void> {
  const db = getDb()
  const managed = sessions.get(sessionId)
  closingSessions.add(sessionId)
  try {
    if (managed) {
      for (const tabId of [...managed.scrollLoops.keys()]) clearScrollLoop(managed, tabId)
      await managed.context.close().catch(() => undefined)
      sessions.delete(sessionId)
    }
    await db.browserTab.updateMany({ where: { sessionId }, data: { status: 'closed', active: false } })
    await db.browserSession.update({ where: { id: sessionId }, data: { status: 'closed' } })
    await logAudit({ action: 'browser.session_closed', message: 'Closed browser session' })
  } finally {
    closingSessions.delete(sessionId)
  }
}

export async function closeAllSessions(): Promise<void> {
  for (const id of [...sessions.keys()]) {
    await closeSession(id).catch(() => undefined)
  }
}
