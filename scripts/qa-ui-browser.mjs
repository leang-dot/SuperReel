import { chromium } from 'playwright'

const URL = process.env.SUPERREEL_UI_URL || 'http://localhost:5173'
const results = []
const runtimeErrors = []
const httpErrors = []

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}

let browser
try {
  const executablePath = process.env.CHROME_PATH || 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
  browser = await chromium.launch({ headless: true, executablePath })
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } })
  const page = await context.newPage()
  page.on('dialog', async (dialog) => dialog.accept())
  page.on('console', (msg) => {
    if (msg.type() === 'error') runtimeErrors.push(`console: ${msg.text()}`)
  })
  page.on('pageerror', (err) => runtimeErrors.push(`pageerror: ${err.message}`))
  page.on('response', (res) => {
    if (res.status() >= 400) httpErrors.push(`${res.status()} ${res.url()}`)
  })

  await page.goto(URL, { waitUntil: 'networkidle', timeout: 30000 })
  await page.getByRole('link', { name: 'Browser Manager', exact: true }).click()
  await page.waitForURL('**/#/browser', { timeout: 10000 })
  await page.getByText('Browser Manager', { exact: true }).first().waitFor()
  check('navigation to browser manager works', true)
  check('create session form visible', await page.getByRole('button', { name: 'Create session', exact: true }).isVisible())
  check('stop all control visible', await page.getByRole('button', { name: 'Stop All', exact: true }).isVisible())

  const sessionName = `UI Browser QA ${Date.now()}`
  await page.getByPlaceholder('Session name (e.g. Main account browser)').fill(sessionName)
  await page.getByRole('button', { name: 'Create session', exact: true }).click()
  const sessionCard = page.getByTestId('browser-session').filter({ hasText: sessionName })
  await sessionCard.waitFor({ timeout: 20000 })
  check('create session via UI', true)

  const tabName = `UI QA Tab ${Date.now()}`
  await sessionCard.getByPlaceholder('Tab name').fill(tabName)
  await sessionCard.getByPlaceholder('https://www.facebook.com or another http(s) URL').fill('http://127.0.0.1:4310/api/health?ui=1')
  await sessionCard.getByRole('button', { name: 'Open tab', exact: true }).click()
  const tabCard = sessionCard.getByTestId('browser-tab').filter({ hasText: tabName })
  await tabCard.waitFor({ timeout: 20000 })
  check('open tab via UI', true)

  await tabCard.getByTitle('Scroll once').click()
  await page.getByText('Scroll once applied', { exact: false }).waitFor({ timeout: 10000 })
  check('scroll once control works', true)

  await tabCard.getByTitle('Start auto scroll').click()
  await tabCard.getByText('scrolling', { exact: true }).waitFor({ timeout: 10000 })
  check('auto scroll starts from UI', true)

  await tabCard.getByTitle('Pause auto scroll').click()
  await tabCard.getByText('paused', { exact: true }).waitFor({ timeout: 10000 })
  check('auto scroll pauses from UI', true)

  await tabCard.getByTitle('Resume auto scroll').click()
  await tabCard.getByText('scrolling', { exact: true }).waitFor({ timeout: 10000 })
  check('auto scroll resumes from UI', true)

  await tabCard.getByTitle('Stop auto scroll').click()
  await tabCard.getByText('scrolling', { exact: true }).waitFor({ state: 'detached', timeout: 10000 })
  check('auto scroll stops from UI', true)

  await tabCard.getByTitle('Close tab').click()
  await tabCard.getByText('closed', { exact: true }).waitFor({ timeout: 10000 })
  check('close tab via UI', true)

  await sessionCard.getByTitle('Close session').click()
  await sessionCard.getByText('not running', { exact: true }).waitFor({ timeout: 10000 })
  check('close session via UI', true)

  const criticalHttpErrors = httpErrors.filter((e) => !/favicon/i.test(e))
  const criticalErrors = runtimeErrors.filter((e) => !/favicon|404/i.test(e))
  check(
    'no critical browser-manager runtime errors',
    criticalErrors.length === 0 && criticalHttpErrors.length === 0,
    [...criticalErrors, ...criticalHttpErrors].join(' | ').slice(0, 500)
  )
} catch (err) {
  check('Browser manager UI QA run', false, err?.message || String(err))
} finally {
  if (browser) await browser.close()
}

const failed = results.filter((r) => !r.ok)
console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`)
if (failed.length) process.exit(1)
