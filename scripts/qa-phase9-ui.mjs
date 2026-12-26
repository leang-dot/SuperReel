import fs from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright'
import { API, MOCK, ROOT, UI, appEnv, dbUrlFor, migrate, resetDb, seedAccountAndMedia, start, stopChild, summarize, waitFor } from './_qa-phase7-harness.mjs'

const { dbPath, url: DATABASE_URL } = dbUrlFor('phase9-ui.db')
const results = []
const consoleErrors = []
const badResponses = []
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}

const routes = [
  { label: 'Dashboard', hash: '#/', text: /Dashboard|Overview/i },
  { label: 'Accounts', hash: '#/accounts', text: /Accounts/i },
  { label: 'Facebook Pages', hash: '#/pages', text: /Pages/i },
  { label: 'Browser Manager', hash: '#/browser', text: /Browser/i },
  { label: 'Media Library', hash: '#/media', text: /Media/i },
  { label: 'Reels Manager', hash: '#/reels', text: /Official Meta API supported/i },
  { label: 'Post Manager', hash: '#/posts', text: /Official Meta API supported/i },
  { label: 'Story Manager', hash: '#/stories', text: /Manual workflow required|manual/i },
  { label: 'Scheduler', hash: '#/scheduler', text: /Create scheduled post|Calendar/i },
  { label: 'Publishing History', hash: '#/history', text: /History/i },
  { label: 'Analytics', hash: '#/analytics', text: /Analytics & Reporting/i },
  { label: 'Automation', hash: '#/automation', text: /Automation/i },
  { label: 'Settings', hash: '#/settings', text: /Storage & diagnostics/i }
]

let mock = null
let app = null
let browser = null
try {
  await resetDb(dbPath)
  await migrate(DATABASE_URL)
  mock = start('mock-p9ui', 'node', ['scripts/mock-meta.mjs'], { MOCK_META_PORT: '4399' })
  await waitFor(`${MOCK}/__state`, 30000)
  app = start('app-p9ui', 'npm', ['run', 'dev'], appEnv(DATABASE_URL))
  await waitFor(`${API}/api/health`, 120000)
  await waitFor(UI, 120000)
  await seedAccountAndMedia('Phase9 UI', check)

  const chromePath = process.env.CHROME_PATH || 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
  let executablePath = chromePath
  try { await fs.access(chromePath) } catch { executablePath = undefined }
  browser = await chromium.launch({ headless: true, executablePath, args: ['--no-sandbox'] })
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } })
  const page = await context.newPage()
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()) })
  page.on('pageerror', (err) => consoleErrors.push(String(err?.message || err)))
  page.on('response', (res) => {
    const url = res.url()
    if (res.status() >= 400 && !/favicon|example\.invalid|\d+\.\d+\.\d+\.\d+/.test(url)) badResponses.push(`${res.status()} ${url}`)
  })

  for (const route of routes) {
    await page.goto(`http://localhost:5173/${route.hash}`, { waitUntil: 'domcontentloaded' })
    if (route.text.source === 'Official Meta API supported') {
      await page.getByText('Official Meta API supported').first().waitFor({ timeout: 15000 }).catch(() => {})
    } else {
      await page.waitForTimeout(450)
    }
    // Pages load on demand, and the first load on a cold dev server takes longer.
    await page.locator('h1').first().waitFor({ timeout: 15000 }).catch(() => {})
    const titleVisible = await page.locator('h1').first().isVisible().catch(() => false)
    const bodyText = await page.locator('body').innerText().catch(() => '')
    check(`${route.label} renders without broken state`, titleVisible && route.text.test(bodyText), `h1=${titleVisible}`)
  }

  // Honest unsupported/blocked states
  await page.goto(`http://localhost:5173/#/stories`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(500)
  check('Story publishing shows honest manual-only state', /Manual workflow required|not available|manual/i.test(await page.locator('body').innerText()))
  await page.goto(`http://localhost:5173/#/automation`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(500)
  check('Automation labels Story as manual-only', /Story \(manual workflow only\)/i.test(await page.locator('body').innerText()))
  const deadSearch = await page.locator('header input').count()
  check('Top bar has no search box that does nothing', deadSearch === 0, `${deadSearch} input(s) in the top bar`)

  // Notifications panel via topbar bell
  await page.getByTestId('topbar-notifications').click()
  await page.waitForTimeout(500)
  check('Notifications panel reachable from topbar', /notifications/i.test(await page.locator('h1, h2, h3').allInnerTexts().then((a) => a.join(' '))))

  // Settings production diagnostics
  await page.goto(`http://localhost:5173/#/settings`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(800)
  const settingsText = await page.locator('body').innerText()
  check('Settings displays real runtime mode', /development|packaged/i.test(settingsText))
  check('Settings displays real database path', /phase9-ui\.db/i.test(settingsText))
  check('Settings displays active backend port', /127\.0\.0\.1:(4310|\d+)/i.test(settingsText))
  check('Settings documents backup and data safety', /back up|backup/i.test(settingsText))

  await page.screenshot({ path: path.join(ROOT, 'artifacts', 'qa-phase9-ui-settings.png'), fullPage: true })

  const allowedErrors = consoleErrors.filter((e) => !/favicon|net::ERR_|Failed to load resource/i.test(e))
  check('no critical renderer errors', allowedErrors.length === 0, allowedErrors.slice(0, 3).join(' | '))
  check('no unexpected 4xx/5xx responses', badResponses.length === 0, badResponses.slice(0, 3).join(' | '))

  summarize(results)
} catch (err) {
  check('Phase 9 UI QA run', false, err?.stack || err?.message || String(err))
  summarize(results)
} finally {
  try { await browser?.close() } catch {}
  await stopChild(app, 'app-p9ui')
  await stopChild(mock, 'mock-p9ui')
}
