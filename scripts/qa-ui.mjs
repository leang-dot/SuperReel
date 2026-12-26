import { chromium } from 'playwright'
import fs from 'node:fs/promises'
import path from 'node:path'

const URL = process.env.SUPERREEL_UI_URL || 'http://localhost:5173'
const ARTIFACTS = path.join(process.cwd(), 'artifacts')
const results = []
const runtimeErrors = []
const httpErrors = []

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}

await fs.mkdir(ARTIFACTS, { recursive: true })

let browser
try {
  const executablePath = process.env.CHROME_PATH || 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
  browser = await chromium.launch({ headless: true, executablePath })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  page.on('console', (msg) => {
    if (msg.type() === 'error') runtimeErrors.push(`console: ${msg.text()}`)
  })
  page.on('pageerror', (err) => runtimeErrors.push(`pageerror: ${err.message}`))
  page.on('response', (res) => {
    if (res.status() >= 400) httpErrors.push(`${res.status()} ${res.url()}`)
  })

  await page.goto(URL, { waitUntil: 'networkidle', timeout: 30000 })
  await page.getByText('Control Center', { exact: true }).waitFor({ timeout: 20000 })
  check('renderer loads dashboard', true)
  check('dashboard shows stats section', await page.getByText('Facebook Accounts', { exact: true }).isVisible())
  check('dashboard shows system status', await page.getByText('System status', { exact: true }).isVisible())
  await page.screenshot({ path: path.join(ARTIFACTS, 'phase1-dashboard.png'), fullPage: true })

  await page.getByRole('link', { name: 'Accounts', exact: true }).click()
  await page.waitForURL('**/#/accounts', { timeout: 10000 })
  await page.getByText('Connected Facebook accounts', { exact: true }).waitFor()
  check('navigation to accounts works', true)

  const accountName = `UI QA ${Date.now()}`
  await page.getByPlaceholder('Add account label (e.g. Main Business Account)').fill(accountName)
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByText(accountName, { exact: true }).waitFor({ timeout: 10000 })
  check('create account via UI', true)
  await page.screenshot({ path: path.join(ARTIFACTS, 'phase1-accounts.png'), fullPage: true })

  page.on('dialog', async (dialog) => dialog.accept())
  await page.getByTitle('Delete local record').first().click()
  await page.getByText(accountName, { exact: true }).waitFor({ state: 'detached', timeout: 10000 })
  check('delete account via UI', true)

  await page.getByRole('link', { name: 'Facebook Pages', exact: true }).click()
  await page.waitForURL('**/#/pages', { timeout: 10000 })
  await page.getByText('Facebook Pages', { exact: true }).first().waitFor()
  check('navigation to pages works', true)
  const noPages = await page.getByText('No Pages found', { exact: true }).isVisible().catch(() => false)
  const pageCards = await page.locator('text=Connected').first().isVisible().catch(() => false)
  const anyPageRow = await page.locator('[class*="card"]').count()
  check('pages page renders (empty state or page list)', noPages || pageCards || anyPageRow > 0, noPages ? 'empty' : 'has pages')

  await page.getByRole('link', { name: 'Media Library', exact: true }).click()
  await page.waitForURL('**/#/media', { timeout: 10000 })
  await page.getByText('Media Library', { exact: true }).first().waitFor()
  check('navigation to media library works', true)
  check('media folder controls visible', await page.getByRole('button', { name: /Scan folder/ }).first().isVisible())

  await page.getByRole('link', { name: 'Settings', exact: true }).click()
  await page.waitForURL('**/#/settings', { timeout: 10000 })
  await page.getByText('General', { exact: true }).waitFor()
  check('navigation to settings works', true)

  const beforeTheme = await page.locator('html').getAttribute('class')
  const lightButton = page.getByRole('button', { name: 'Light', exact: true })
  const darkButton = page.getByRole('button', { name: 'Dark', exact: true })
  if (beforeTheme?.includes('light')) {
    await darkButton.click()
    await page.locator('html.dark').waitFor({ timeout: 5000 })
    await lightButton.click()
    await page.locator('html.light').waitFor({ timeout: 5000 })
  } else {
    await lightButton.click()
    await page.locator('html.light').waitFor({ timeout: 5000 })
    await darkButton.click()
    await page.locator('html.dark').waitFor({ timeout: 5000 })
  }
  check('theme toggle works and restores original', true, beforeTheme || '')

  const criticalHttpErrors = httpErrors.filter((e) => !/favicon|example\.invalid|ERR_NAME_NOT_RESOLVED/i.test(e))
  const criticalErrors = runtimeErrors.filter((e) => !/favicon|404|ERR_NAME_NOT_RESOLVED|example\.invalid/i.test(e))
  check(
    'no critical renderer runtime errors',
    criticalErrors.length === 0 && criticalHttpErrors.length === 0,
    [...criticalErrors, ...criticalHttpErrors].join(' | ').slice(0, 500)
  )
} catch (err) {
  check('UI QA run', false, err?.message || String(err))
} finally {
  if (browser) await browser.close()
}

const failed = results.filter((r) => !r.ok)
console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`)
if (failed.length) process.exit(1)
