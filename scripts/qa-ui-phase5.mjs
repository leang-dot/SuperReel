import { chromium } from 'playwright'
import fs from 'node:fs/promises'
import path from 'node:path'

const URL = process.env.SUPERREEL_UI_URL || 'http://localhost:5173'
const API = process.env.SUPERREEL_API || 'http://127.0.0.1:4310'
const ARTIFACTS = path.join(process.cwd(), 'artifacts')
const results = []
const runtimeErrors = []
const httpErrors = []

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}

await fs.mkdir(ARTIFACTS, { recursive: true })
const stamp = Date.now()

async function ensureMedia() {
  const foldersRes = await fetch(`${API}/api/media/folders`).then(r=>r.json())
  let folder = (foldersRes.data||[]).find((f) => f.folderName === 'UI Phase5 QA')
  if (!folder) {
    const created = await fetch(`${API}/api/media/folders`, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ folderName:'UI Phase5 QA' }) }).then(r=>r.json())
    folder = created.data
  }
  const filesRes = await fetch(`${API}/api/media/files?folderId=${encodeURIComponent(folder.id)}`).then(r=>r.json())
  const files = filesRes.data || []
  const hasVideo = files.some((f)=>f.mediaType==='video')
  const hasImage = files.some((f)=>f.mediaType==='image')
  const paths = []
  if (!hasImage) {
    const p = path.join(ARTIFACTS, `ui-phase5-${stamp}.png`)
    await fs.writeFile(p, Buffer.from('89504E470D0A1A0A0000000D49484452','hex'))
    paths.push(p)
  }
  if (!hasVideo) {
    const p = path.join(ARTIFACTS, `ui-phase5-${stamp}.mp4`)
    await fs.writeFile(p, Buffer.from('fake-mp4-content-for-ui-phase5'))
    paths.push(p)
  }
  if (paths.length) {
    await fetch(`${API}/api/media/import`, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ filePaths: paths, folderId: folder.id }) })
  }
}

let browser
try {
  await ensureMedia()
  const executablePath = process.env.CHROME_PATH || 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
  browser = await chromium.launch({ headless: true, executablePath })
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } })
  const page = await context.newPage()
  page.on('console', (msg) => { if (msg.type() === 'error' || msg.type() === 'warning') runtimeErrors.push(`${msg.type()}: ${msg.text()}`) })
  page.on('pageerror', (err) => runtimeErrors.push(`pageerror: ${err.message}`))
  page.on('response', (res) => { if (res.status() >= 400 && !res.url().includes('favicon')) httpErrors.push(`${res.status()} ${res.url()}`) })

  await page.goto(URL, { waitUntil: 'networkidle', timeout: 60000 })
  await page.getByRole('link', { name: 'Reels Manager', exact: true }).click()
  await page.waitForTimeout(1000)
  await page.screenshot({ path: path.join(ARTIFACTS, 'phase5-reels.png'), fullPage: true })
  check('Reels page renders', await page.locator('h2.page-title', { hasText: 'Reels Manager' }).isVisible().catch(()=>false))
  await page.getByText('Official Meta API supported').first().waitFor({ timeout: 15000 }).catch(()=>{})
  check('Reels capability message shown', await page.getByText('Official Meta API supported').first().isVisible().catch(()=>false))

  // select first account if needed
  const accountSelect = page.locator('select').first()
  await accountSelect.waitFor({ timeout: 10000 })
  const optionCount = await accountSelect.locator('option').count()
  if (optionCount > 1) await accountSelect.selectOption({ index: 1 })
  await page.waitForTimeout(500)
  // select first page checkbox
  const pageCheckbox = page.locator('label:has-text("mock_page") input[type="checkbox"], label input[type="checkbox"]').nth(0)
  if (await pageCheckbox.count()) await pageCheckbox.check({ force: true }).catch(()=>{})
  // select first media
  const mediaButtons = page.locator('button:has-text(".mp4"), button:has-text("Video")')
  if (await mediaButtons.count()) await mediaButtons.first().click().catch(()=>{})
  await page.getByPlaceholder('Write a caption...').fill(`UI Phase 5 reel ${stamp}`)
  await page.getByPlaceholder('#superreel #facebook').fill('#ui #phase5')
  check('Publish confirmation checkbox present', await page.getByText('I confirm I want to').isVisible().catch(()=>false))
  await page.getByText('I confirm I want to').click({ force: true }).catch(()=>{})
  await page.getByRole('button', { name: 'Save draft' }).click().catch(()=>{})
  await page.waitForTimeout(1500)
  check('Draft/job feedback shown', await page.getByText(/Draft saved|Publishing job created|Manual workflow|publishing/i).first().isVisible().catch(()=>false))

  await page.getByRole('link', { name: 'Post Manager', exact: true }).click()
  await page.waitForTimeout(1000)
  await page.screenshot({ path: path.join(ARTIFACTS, 'phase5-picture.png'), fullPage: true })
  check('Post Manager page renders', await page.locator('h2.page-title', { hasText: 'Post Manager' }).isVisible().catch(()=>false))

  await page.getByRole('link', { name: 'Story Manager', exact: true }).click()
  await page.waitForTimeout(1000)
  await page.screenshot({ path: path.join(ARTIFACTS, 'phase5-story.png'), fullPage: true })
  check('Story Manager page renders', await page.locator('h2.page-title', { hasText: 'Story Manager' }).isVisible().catch(()=>false))
  check('Story manual workflow warning shown', await page.getByText('Manual workflow required').isVisible().catch(()=>false))

  await page.getByRole('link', { name: 'Publishing History', exact: true }).click()
  await page.waitForTimeout(1000)
  await page.screenshot({ path: path.join(ARTIFACTS, 'phase5-history.png'), fullPage: true })
  check('Publishing History page renders', await page.locator('h2.page-title', { hasText: 'Publishing History' }).isVisible().catch(()=>false))
  check('History filter controls present', await page.getByRole('button', { name: 'Apply filters' }).isVisible().catch(()=>false))
  await page.getByPlaceholder('Search caption, page, error, post id...').fill('UI Phase 5')
  await page.getByRole('button', { name: 'Apply filters' }).click()
  await page.waitForTimeout(1000)
  check('History search/filter interaction works', await page.getByText('History records').isVisible().catch(()=>false))

  const severe = runtimeErrors.filter((m) => !/favicon/i.test(m) && !/Failed to load resource.*(favicon|ERR_NAME_NOT_RESOLVED)/i.test(m) && !/React Router Future Flag Warning/i.test(m) && !/example\.invalid/i.test(m))
  check('No severe browser runtime errors', severe.length === 0, severe.slice(0, 3).join(' | '))
  const badHttp = httpErrors.filter((u) => !/favicon|example\.invalid|ERR_NAME_NOT_RESOLVED/i.test(u))
  check('No unexpected HTTP 4xx/5xx in UI flow', badHttp.length === 0, badHttp.slice(0, 3).join(' | '))
} catch (err) {
  check('UI Phase 5 QA execution', false, err?.message || String(err))
} finally {
  if (browser) await browser.close().catch(() => {})
}

const failed = results.filter((r) => !r.ok)
console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`)
if (failed.length) process.exit(1)
