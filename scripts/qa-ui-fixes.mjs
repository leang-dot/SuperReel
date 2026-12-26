// Drives the screens for the problems listed in fix/FIX-LIST.md. Isolated database, mock Meta.
import fs from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import { PrismaClient } from '@prisma/client'
import { API, MOCK, ROOT, UI, api, appEnv, dbUrlFor, migrate, resetDb, seedAccountAndMedia, start, stopChild, summarize, waitFor } from './_qa-phase7-harness.mjs'

const { dbPath, url: DATABASE_URL } = dbUrlFor('ui-fixes.db')
const results = []
const consoleErrors = []
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}
const post = (url, body) => api(url, { method: 'POST', body: JSON.stringify(body) })
let mock, app, prisma, browser, page

try {
  await resetDb(dbPath)
  await migrate(DATABASE_URL)
  prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } })
  mock = start('mock-fixes', 'node', ['scripts/mock-meta.mjs'], { MOCK_META_PORT: new URL(MOCK).port })
  await waitFor(`${MOCK}/__state`, 30_000)
  // No Meta app in the environment: the user has to be able to add one in Settings.
  app = start('app-fixes', 'npm', ['run', 'dev'], { ...appEnv(DATABASE_URL), META_APP_ID: '', META_APP_SECRET: '' })
  await waitFor(`${API}/api/health`, 120_000)
  await waitFor(UI, 120_000)

  const chromePath = process.env.CHROME_PATH
  const executablePath = chromePath && await fs.access(chromePath).then(() => chromePath, () => undefined)
  browser = await chromium.launch({ headless: true, executablePath })
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  page.setDefaultTimeout(15_000)
  page.on('console', (m) => { if (m.type() === 'error' && !/example\.invalid|ERR_NAME/.test(m.text() + m.location().url)) consoleErrors.push(m.text()) })
  page.on('pageerror', (e) => consoleErrors.push(String(e.message)))
  page.on('dialog', (d) => d.accept())
  const go = async (route, title) => { await page.goto(`${UI.replace(/\/?#?\/?$/, '')}/#/${route}`); await page.getByRole('heading', { level: 1, name: title }).waitFor() }
  const shot = (name) => page.screenshot({ path: path.join(ROOT, 'artifacts', `qa-ui-fixes-${name}.png`), fullPage: false })

  // Settings
  await go('settings', 'Settings')
  await page.getByTestId('meta-app-id').fill('mock_app_id')
  await page.getByTestId('meta-app-secret').fill('mock_app_secret')
  await page.getByTestId('meta-save').click()
  await page.getByTestId('meta-message').waitFor()
  const status = await api('/api/auth/meta/status')
  check('Meta app can be added in Settings', status.configured && status.source === 'app', await page.getByTestId('meta-message').innerText())
  check('the secret does not come back to the screen', (await page.getByTestId('meta-app-secret').inputValue()) === '' && !JSON.stringify(status).includes('mock_app_secret'))
  check('the App ID stays in its box', (await page.getByTestId('meta-app-id').inputValue()) === 'mock_app_id')
  const stored = await prisma.appSetting.findMany()
  check('the secret is not stored as plain text', !JSON.stringify(stored).includes('mock_app_secret'))
  await shot('settings')

  const seeded = await seedAccountAndMedia('UI Fixes', check)
  const base = { accountId: seeded.account.id, contentType: 'picture', mediaIds: [seeded.image.id] }

  // Editing a post in another timezone must not move it.
  const scheduled = await post('/api/schedule', { ...base, pageIds: [seeded.page.id], caption: 'TZ post', scheduledAt: '2027-03-20T09:30', timezone: 'America/New_York' })
  const before = (await prisma.publishJob.findUnique({ where: { id: scheduled.id } })).scheduledAt.toISOString()
  check('a time is read in the chosen timezone', before === '2027-03-20T13:30:00.000Z', before)
  await go('scheduler', 'Scheduler')
  for (let i = 0; i < 24 && !(await page.getByText('March 2027').count()); i++) await page.getByRole('button', { name: 'Next month' }).click()
  const row = page.getByTestId('schedule-item').filter({ hasText: 'TZ post' })
  await row.getByRole('button', { name: 'Edit', exact: true }).click()
  const shown = await page.locator('input[type="datetime-local"]').first().inputValue()
  check('edit shows the time in the post timezone', shown === '2027-03-20T09:30', shown)
  await page.getByPlaceholder('Write a caption...').fill('TZ post changed')
  await shot('schedule-edit')
  await page.getByRole('button', { name: 'Update schedule' }).click()
  await page.getByText('Scheduled post updated.').waitFor()
  const after = await prisma.publishJob.findUnique({ where: { id: scheduled.id } })
  check('changing only the caption keeps the time', after.scheduledAt.toISOString() === before && after.caption === 'TZ post changed', after.scheduledAt.toISOString())

  // Publishing: failure and uncertainty
  await go('posts', 'Post Manager')
  const pickPage = async (name, on) => { const box = page.locator('label').filter({ hasText: name }).getByRole('checkbox').first(); if (await box.isChecked() !== on) await box.click() }
  const compose = async (names, caption) => {
    for (const p of seeded.pages) await pickPage(p.pageName, names.includes(p.pageName))
    await page.getByRole('button', { name: /picture\.png/ }).first().click()
    await page.getByPlaceholder('Write a caption...').fill(caption)
    await page.getByRole('checkbox', { name: /I confirm/ }).check()
    await page.getByTestId('publish-now').click()
    await page.getByTestId('publish-result').waitFor({ timeout: 30_000 })
    return page.getByTestId('publish-result').innerText()
  }
  const failed = await compose([seeded.failPage.pageName], 'fails here')
  const [btn, msg] = [await page.getByTestId('publish-now').boundingBox(), await page.getByTestId('publish-result').boundingBox()]
  check('a failed publish is explained beside the button', /0 of 1 Page published, 1 failed/.test(failed) && Math.abs(msg.y - btn.y) < 140, failed)
  await shot('publish-failed')
  await go('settings', 'Settings')
  await go('posts', 'Post Manager')
  const unsure = await compose([seeded.page.pageName], 'lost [DROP_RESPONSE]')
  check('a lost answer asks the user to check', /1 to check on Facebook/.test(unsure), unsure)
  const job = page.getByTestId('publish-job').filter({ hasText: 'lost [DROP_RESPONSE]' })
  await shot('publish-unsure')
  await job.getByRole('button', { name: 'Yes, it is on the Page' }).click()
  await job.getByText('Published').first().waitFor()
  check('the user can confirm the post is there', (await prisma.publishJob.findFirst({ where: { caption: { contains: 'lost' } } })).status === 'Published')

  // Dashboard points at the failure
  await go('', 'Control Center')
  await page.getByTestId('needs-attention').getByText('fails here').waitFor()
  check('the dashboard shows what needs attention', true)

  // Approval preview and rejection (window.prompt does not exist in Electron)
  await page.addInitScript(() => { window.prompt = () => { throw new Error('prompt() is not supported.') } })
  await page.reload()
  const task = await post('/api/automation/tasks', { ...base, name: 'Approve me', pageIds: [seeded.page.id], mediaSource: 'manual', caption: 'Look before approving', scheduleType: 'one_time', scheduledAt: new Date(Date.now() + 3_600_000).toISOString(), timezone: 'UTC', requiresApproval: true, enabled: true, status: 'active' })
  await prisma.automationTask.update({ where: { id: task.id }, data: { nextRunAt: new Date(Date.now() - 60_000), scheduledAt: new Date(Date.now() - 60_000) } })
  await go('automation', 'Automation Dashboard')
  await page.getByTestId('automation-run-due').click()
  const approval = page.getByTestId('automation-approval').first()
  await approval.waitFor()
  const text = await approval.innerText()
  await page.waitForFunction(() => { const i = document.querySelector('[data-testid="automation-approval"] img'); return i && i.complete }, null, { timeout: 5000 }).catch(() => {})
  check('approval shows Page, caption and picture first', text.includes('Look before approving') && text.includes(seeded.page.pageName) && await approval.locator('img').count() === 1)
  await approval.scrollIntoViewIfNeeded()
  await shot('approval')
  await approval.getByTestId('automation-reject').click()
  await approval.getByTestId('automation-reject-reason').fill('Wrong picture')
  await approval.getByTestId('automation-reject-confirm').click()
  await approval.waitFor({ state: 'detached' })
  const run = await prisma.automationTaskExecution.findFirst({ where: { taskId: task.id } })
  check('a run can be rejected with a reason', run.approvalStatus === 'rejected' && JSON.stringify(run).includes('Wrong picture'), run.status)

  // Keyboard focus is visible
  await go('', 'Control Center')
  let visible = 0
  const hidden = []
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab')
    // Tab leaves the page once after the last control; that is not a control.
    if (await page.evaluate(() => document.activeElement === document.body)) await page.keyboard.press('Tab')
    visible += await page.evaluate(() => { const s = getComputedStyle(document.activeElement); const ok = s.boxShadow !== 'none' || s.outlineStyle !== 'none'; return ok ? '' : document.activeElement.outerHTML.slice(0, 160) }).then((x) => { if (x) hidden.push(x); return x ? 0 : 1 })
  }
  check('keyboard focus can be seen', visible === 12, `${visible} of 12 stops ${hidden.join(' ')}`)
  check('no console errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '))
} catch (error) {
  check('run completed', false, String(error?.message || error).slice(0, 600))
  await page?.screenshot({ path: path.join(ROOT, 'artifacts', 'qa-ui-fixes-error.png') }).catch(() => {})
} finally {
  await browser?.close().catch(() => {})
  await prisma?.$disconnect().catch(() => {})
  await stopChild(app, 'app-fixes')
  await stopChild(mock, 'mock-fixes')
  await delay(300)
  summarize(results)
}
