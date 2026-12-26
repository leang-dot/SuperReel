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

async function cleanupFolders() {
  try {
    const res = await fetch(`${API}/api/media/folders`)
    const body = await res.json()
    for (const folder of body.data || []) {
      if (folder.folderName.startsWith(`UI Media QA ${stamp}`)) {
        await fetch(`${API}/api/media/folders/${folder.id}?deleteFromDisk=true`, { method: 'DELETE' })
      }
    }
  } catch {}
}

await fs.mkdir(ARTIFACTS, { recursive: true })
const stamp = Date.now()
const fileName = `ui-upload-${stamp}.png`
const filePath = path.join(ARTIFACTS, fileName)
const pngBytes = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)
await fs.writeFile(filePath, Buffer.concat([pngBytes, Buffer.from(`UI-${stamp}`)]))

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
  await page.getByRole('link', { name: 'Media Library', exact: true }).click()
  await page.waitForURL('**/#/media', { timeout: 10000 })
  await page.getByText('Media Library', { exact: true }).first().waitFor()
  check('navigation to media library works', true)
  check('folder and upload controls visible', await page.getByPlaceholder('New folder name').isVisible() && await page.getByTestId('media-dropzone').isVisible())
  check('import and upload controls visible', await page.getByRole('button', { name: 'Import files', exact: true }).isVisible() && await page.getByRole('button', { name: 'Upload files', exact: true }).first().isVisible())

  const folderName = `UI Media QA ${stamp}`
  await page.getByPlaceholder('New folder name').fill(folderName)
  await page.getByTitle('Create folder', { exact: true }).click()
  let folderCard = page.getByTestId('media-folder').filter({ hasText: folderName })
  await folderCard.waitFor({ timeout: 15000 })
  check('create folder via UI', true)

  await page.getByTestId('media-upload-input').setInputFiles(filePath)
  const fileCard = page.getByTestId('media-file').filter({ hasText: fileName })
  await fileCard.waitFor({ timeout: 20000 })
  check('upload file via UI', true)
  check('image preview renders', await fileCard.locator('img').isVisible())

  await fileCard.click()
  const editPanel = page.getByTestId('media-file-edit-panel')
  await editPanel.waitFor({ timeout: 10000 })
  check('media details panel opens', await editPanel.getByPlaceholder('Filename').inputValue() === fileName)

  await editPanel.getByPlaceholder('Description').fill('UI QA description')
  await editPanel.getByPlaceholder('Tags (comma separated)').fill('ui, qa')
  await editPanel.getByTestId('media-edit-status').selectOption('draft')
  await editPanel.getByRole('button', { name: 'Save changes', exact: true }).click()
  await page.getByText('Media details updated.', { exact: true }).waitFor({ timeout: 10000 })
  check('edit media metadata via UI', true)

  await fileCard.getByLabel(`Select ${fileName}`).check()
  await page.getByTestId('media-batch-bar').waitFor({ timeout: 10000 })
  check('batch selection activates toolbar', true)
  await page.getByTestId('media-batch-status').selectOption('published')
  await page.getByRole('button', { name: 'Apply status', exact: true }).click()
  await page.getByText('Updated status:', { exact: false }).waitFor({ timeout: 10000 })
  await fileCard.getByText('published', { exact: true }).waitFor({ timeout: 10000 })
  check('batch status update via UI', true)

  await fileCard.click()
  await editPanel.waitFor()
  await editPanel.getByRole('button', { name: 'Delete record', exact: true }).click()
  await fileCard.waitFor({ state: 'detached', timeout: 10000 })
  check('delete media record via UI', true)

  folderCard = page.getByTestId('media-folder').filter({ hasText: folderName })
  await folderCard.getByTitle('Rename folder', { exact: true }).click()
  const renamed = `${folderName} renamed`
  await page.getByPlaceholder('Folder name', { exact: true }).fill(renamed)
  await page.getByTitle('Save folder name', { exact: true }).click()
  await page.getByTestId('media-folder').filter({ hasText: renamed }).waitFor({ timeout: 10000 })
  check('rename folder via UI', true)

  await page.getByTestId('media-folder').filter({ hasText: renamed }).getByTitle('Delete folder', { exact: true }).click()
  await page.getByTestId('media-folder').filter({ hasText: renamed }).waitFor({ state: 'detached', timeout: 10000 })
  check('delete folder via UI', true)

  const criticalHttpErrors = httpErrors.filter((e) => !/favicon/i.test(e))
  const criticalErrors = runtimeErrors.filter((e) => !/favicon|404/i.test(e))
  check(
    'no critical media-library runtime errors',
    criticalErrors.length === 0 && criticalHttpErrors.length === 0,
    [...criticalErrors, ...criticalHttpErrors].join(' | ').slice(0, 500)
  )
} catch (err) {
  check('Media library UI QA run', false, err?.message || String(err))
} finally {
  if (browser) await browser.close()
  await cleanupFolders()
  await fs.rm(filePath, { force: true }).catch(() => undefined)
}

const failed = results.filter((r) => !r.ok)
console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`)
if (failed.length) process.exit(1)
