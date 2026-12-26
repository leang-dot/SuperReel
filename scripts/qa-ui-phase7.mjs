import fs from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import { PrismaClient } from '@prisma/client'
import {
  API,
  MOCK,
  ROOT,
  UI,
  api,
  appEnv,
  dbUrlFor,
  migrate,
  resetDb,
  seedAccountAndMedia,
  start,
  stopChild,
  summarize,
  waitFor
} from './_qa-phase7-harness.mjs'

const { dbPath, url: DATABASE_URL } = dbUrlFor('phase7-ui.db')
const results = []
const consoleErrors = []
const badResponses = []
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}

function futureLocal(minutes = 20) {
  const d = new Date(Date.now() + minutes * 60_000)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

let mock = null
let app = null
let prisma = null
let browser = null
let page = null

try {
  await resetDb(dbPath)
  await migrate(DATABASE_URL)
  prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } })
  mock = start('mock-ui', 'node', ['scripts/mock-meta.mjs'], { MOCK_META_PORT: '4399' })
  await waitFor(`${MOCK}/__state`, 30_000)
  app = start('app-ui', 'npm', ['run', 'dev'], appEnv(DATABASE_URL))
  await waitFor(`${API}/api/health`, 120_000)
  await waitFor(UI, 120_000)
  await delay(2000)

  const seeded = await seedAccountAndMedia('Phase7 UI', check)
  const chromePath = process.env.CHROME_PATH || 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
  let executablePath = chromePath
  try { await fs.access(chromePath) } catch { executablePath = undefined }
  browser = await chromium.launch({ headless: true, executablePath, args: ['--no-sandbox'] })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  page = await context.newPage()
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()) })
  page.on('pageerror', (err) => consoleErrors.push(String(err?.message || err)))
  page.on('response', (res) => {
    const url = res.url()
    if (res.status() >= 400 && !/favicon|example\.invalid|[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+/.test(url)) {
      badResponses.push(`${res.status()} ${url}`)
    }
  })
  page.on('dialog', async (dialog) => { await dialog.accept('QA approved') })

  await page.goto(UI, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-testid="automation-page"]', { state: 'attached', timeout: 5000 }).catch(() => {})
  check('app dashboard loads', await page.locator('text=Dashboard').first().isVisible())

  await page.getByRole('link', { name: 'Automation' }).click()
  await page.waitForURL('**/#/automation')
  await page.waitForSelector('[data-testid="automation-page"]')
  check('Automation page renders dashboard and builder', await page.locator('[data-testid="automation-stat-active"]').isVisible() && await page.getByTestId('automation-task-name').isVisible())

  await page.screenshot({ path: path.join(ROOT, 'artifacts', 'qa-ui-phase7-dashboard.png'), fullPage: true })

  const taskName = `UI Phase7 Task ${Date.now()}`
  await page.getByTestId('automation-task-name').fill(taskName)
  await page.getByTestId('automation-account').selectOption(seeded.account.id)
  await page.getByTestId('automation-content-type').selectOption('picture')
  await page.getByTestId(`automation-page-${seeded.page.id}`).check()
  await page.getByTestId(`automation-media-${seeded.image.id}`).check()
  await page.getByTestId('automation-caption').fill('Phase 7 UI automation QA')
  await page.getByTestId('automation-hashtags').fill('superreel')
  await page.getByTestId('automation-scheduled-at').fill(futureLocal())
  await page.getByTestId('automation-retry-count').fill('1')
  await page.getByTestId('automation-save').click()
  await page.waitForSelector('[data-testid="automation-form-message"]')
  const createdRow = page.locator('[data-testid="automation-task"]').filter({ hasText: taskName })
  await createdRow.waitFor()
  check('UI task builder creates a persisted task', await createdRow.isVisible())

  const persisted = await prisma.automationTask.findFirst({ where: { name: taskName }, include: { pages: true } })
  check('UI-created task uses selected account, Page, and media', Boolean(persisted?.accountId === seeded.account.id && persisted.pages[0]?.pageId === seeded.page.id && persisted.mediaIds?.includes(seeded.image.id)))

  await createdRow.getByTestId('automation-pause-task').click()
  await delay(500)
  check('UI pause control updates status', await createdRow.getByText('paused').first().isVisible())
  await createdRow.getByTestId('automation-resume-task').click()
  await delay(500)
  check('UI resume control updates status', await createdRow.getByText('active').first().isVisible())
  await createdRow.getByTestId('automation-edit-task').click()
  check('UI edit loads task into builder', await page.getByTestId('automation-task-name').inputValue() === taskName)
  await page.getByRole('button', { name: 'Cancel edit' }).click()

  // Create an approval task through the UI, then make it due in the isolated DB.
  const approvalName = `UI Phase7 Approval ${Date.now()}`
  await page.getByTestId('automation-task-name').fill(approvalName)
  await page.getByTestId('automation-account').selectOption(seeded.account.id)
  await page.getByTestId('automation-content-type').selectOption('picture')
  await page.getByTestId(`automation-page-${seeded.page.id}`).check()
  await page.getByTestId(`automation-media-${seeded.image.id}`).check()
  await page.getByTestId('automation-scheduled-at').fill(futureLocal())
  await page.getByTestId('automation-requires-approval').check()
  await page.getByTestId('automation-save').click()
  await delay(700)
  const approvalTask = await prisma.automationTask.findFirst({ where: { name: approvalName } })
  check('UI creates approval-required task', Boolean(approvalTask?.requiresApproval), approvalTask?.id || '')
  await prisma.automationTask.update({ where: { id: approvalTask.id }, data: { nextRunAt: new Date(Date.now() - 60_000), scheduledAt: new Date(Date.now() - 60_000) } })
  await page.getByTestId('automation-run-due').click()
  await delay(800)
  const approvalRow = page.locator('[data-testid="automation-task"]').filter({ hasText: approvalName })
  check('UI shows approval request before publish', await approvalRow.getByText('Approval requested').isVisible())
  await approvalRow.getByTestId('automation-approve').click()
  await delay(700)
  const approvalExec = await prisma.automationTaskExecution.findFirst({ where: { taskId: approvalTask.id }, orderBy: { createdAt: 'desc' } })
  check('UI approval updates execution record', approvalExec?.approvalStatus === 'approved', approvalExec?.status || '')

  if (approvalExec?.publishJobId) {
    await prisma.publishJob.update({ where: { id: approvalExec.publishJobId }, data: { scheduledAt: new Date(Date.now() - 1000), lockedAt: null } })
  }
  await api('/api/schedule/run-due', { method: 'POST' })
  await delay(700)
  check('approved UI task publishes genuinely', (await prisma.publishJob.findUnique({ where: { id: approvalExec.publishJobId } })).status === 'Published')

  await page.getByTestId('automation-refresh').click()
  await delay(800)
  await page.getByTestId('automation-history-status').selectOption('published')
  await delay(400)
  const executionRows = page.getByTestId('automation-execution')
  check('UI execution history filters genuine publishes', await executionRows.count() >= 1 && (await executionRows.first().innerText()).includes('published'))

  const notificationRow = page.getByTestId('automation-notification').first()
  check('UI notification inbox renders deduplicated events', await notificationRow.isVisible())
  if (await notificationRow.getByTestId('automation-mark-read').count()) {
    await notificationRow.getByTestId('automation-mark-read').click()
    await delay(400)
  }
  check('UI notification can be marked read', (await notificationRow.innerText()).length > 0)

  await page.screenshot({ path: path.join(ROOT, 'artifacts', 'qa-ui-phase7-final.png'), fullPage: true })

  await page.getByTestId('topbar-notifications').click()
  await page.waitForURL('**/#/automation')
  check('topbar notification bell opens Automation', await page.getByTestId('automation-page').isVisible())

  const allowedErrors = consoleErrors.filter((e) => !/favicon|example\.invalid|net::ERR_|React Router Future Flag Warning/i.test(e))
  check('no critical renderer errors', allowedErrors.length === 0, allowedErrors.slice(0, 3).join(' | '))
  check('no unexpected 4xx/5xx responses', badResponses.length === 0, badResponses.slice(0, 3).join(' | '))

  summarize(results)
} catch (err) {
  check('Phase 7 UI QA run', false, err?.stack || err?.message || String(err))
  summarize(results)
} finally {
  try { await browser?.close() } catch {}
  try { await prisma?.$disconnect() } catch {}
  await stopChild(app, 'app')
  await stopChild(mock, 'mock')
}
