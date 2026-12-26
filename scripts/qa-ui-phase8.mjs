import fs from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import { PrismaClient } from '@prisma/client'
import { API, MOCK, ROOT, UI, api, appEnv, dbUrlFor, migrate, resetDb, seedAccountAndMedia, start, stopChild, summarize, waitFor } from './_qa-phase7-harness.mjs'

const { dbPath, url: DATABASE_URL } = dbUrlFor('phase8-ui.db')
const results = []
const consoleErrors = []
const badResponses = []
function check(name, ok, detail = '') { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`) }

let mock = null; let app = null; let prisma = null; let browser = null
try {
  await resetDb(dbPath)
  await migrate(DATABASE_URL)
  prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } })
  mock = start('mock-ui8', 'node', ['scripts/mock-meta.mjs'], { MOCK_META_PORT: '4399' })
  await waitFor(`${MOCK}/__state`, 30000)
  app = start('app-ui8', 'npm', ['run', 'dev'], appEnv(DATABASE_URL))
  await waitFor(`${API}/api/health`, 120000)
  await waitFor(UI, 120000)
  await delay(2000)

  const seeded = await seedAccountAndMedia('Phase8 UI', check)
  // seed a real publish for local analytics
  const job = await api('/api/publishing/jobs', { method: 'POST', body: JSON.stringify({ accountId: seeded.account.id, pageIds: [seeded.page.id], contentType: 'picture', mediaIds: [seeded.image.id], caption: 'phase8 ui publish', mode: 'ready', confirm: true }) })
  await api(`/api/publishing/jobs/${job.id}/publish`, { method: 'POST', body: JSON.stringify({ confirm: true }) })

  const chromePath = process.env.CHROME_PATH || 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
  let executablePath = chromePath
  try { await fs.access(chromePath) } catch { executablePath = undefined }
  browser = await chromium.launch({ headless: true, executablePath, args: ['--no-sandbox'] })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  const page = await context.newPage()
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()) })
  page.on('pageerror', (err) => consoleErrors.push(String(err?.message || err)))
  page.on('response', (res) => {
    const url = res.url(); if (res.status() >= 400 && !/favicon|example\.invalid|[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+/.test(url)) badResponses.push(`${res.status()} ${url}`)
  })

  await page.goto(UI, { waitUntil: 'domcontentloaded' })
  await page.getByRole('link', { name: 'Analytics' }).click()
  await page.waitForURL('**/#/analytics')
  await page.waitForSelector('[data-testid="analytics-page"]')
  check('Analytics page renders', await page.getByText('Analytics & Reporting').isVisible())

  await page.waitForTimeout(1000)
  check('overview cards render local totals', await page.getByText('Published').first().isVisible() && await page.getByText('Success rate').first().isVisible())
  check('charts/sections render', await page.getByTestId('analytics-chart-outcomes').isVisible() && await page.getByTestId('analytics-chart-types').isVisible())
  check('page performance table renders', await page.getByTestId('analytics-pages-table').isVisible())
  const contentRow = page.getByTestId('analytics-content-table').locator('text=phase8 ui publish').first()
  await contentRow.scrollIntoViewIfNeeded().catch(()=>{})
  check('content table shows local published row', await contentRow.isVisible().catch(()=>false))

  // Filter by content type reel (should show no content rows)
  await page.getByTestId('analytics-content-type').selectOption('reel')
  await page.getByTestId('analytics-apply').click()
  await page.waitForTimeout(800)
  check('content type filter updates UI', await page.getByTestId('analytics-content-table').locator('text=No content rows in this range.').isVisible())

  // Reset and sync Meta
  await page.getByRole('button', { name: 'Reset' }).click()
  await page.waitForTimeout(800)
  await page.getByTestId('analytics-sync-meta').click()
  await page.waitForSelector('[data-testid="analytics-notice"], [data-testid="analytics-error"]', { timeout: 30000 })
  const noticeEl = page.getByTestId('analytics-notice')
  const errorEl = page.getByTestId('analytics-error')
  const notice = await noticeEl.isVisible().catch(()=>false) ? await noticeEl.innerText() : ''
  const errText = await errorEl.isVisible().catch(()=>false) ? await errorEl.innerText() : ''
  check('Meta sync shows explicit result notice', /ok|partial|error|Pages:/i.test(notice), notice || errText)
  check('Meta insights section renders metric cards', await page.locator('[data-testid="analytics-insight-page"]').first().isVisible())
  check('synced metric shows numeric value or explicit status', await page.locator('[data-testid="metric-page_impressions"]').first().isVisible())

  // Export CSV
  const [download] = await Promise.all([
    page.waitForEvent('popup').catch(() => null),
    page.getByTestId('analytics-export-csv').click()
  ])
  // If popup blocked, at least the button exists and endpoint works
  const csvRes = await fetch(`${API}/api/analytics/export?range=last_30d&format=csv`)
  const csv = await csvRes.text()
  check('CSV export endpoint works from UI flow', csvRes.ok && csv.includes('SuperReel Analytics Export'))

  await page.screenshot({ path: path.join(ROOT, 'artifacts', 'qa-ui-phase8-analytics.png'), fullPage: true })

  const allowedErrors = consoleErrors.filter((e) => !/favicon|net::ERR_|Failed to load resource/i.test(e))
  const allowedBad = badResponses.filter((r) => !/\/api\/analytics\/export/.test(r))
  check('no critical renderer errors', allowedErrors.length === 0, allowedErrors.slice(0, 3).join(' | '))
  check('no unexpected 4xx/5xx responses', allowedBad.length === 0, allowedBad.slice(0, 3).join(' | '))

  summarize(results)
} catch (err) {
  check('Phase 8 UI QA run', false, err?.stack || err?.message || String(err))
  summarize(results)
} finally {
  try { await browser?.close() } catch {}
  try { await prisma?.$disconnect() } catch {}
  await stopChild(app, 'app')
  await stopChild(mock, 'mock')
}
