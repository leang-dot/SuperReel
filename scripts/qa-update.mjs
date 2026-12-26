// The update bar in the built app, against a local update server. Nothing is really installed. Run "npm run build" first.
import { _electron } from 'playwright'
import { createHash } from 'node:crypto'
import { execSync } from 'node:child_process'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

const ROOT = process.cwd()
const ART = path.join(ROOT, 'artifacts', 'qa-runtime')
const current = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version
const next = current.replace(/\d+$/, (n) => String(Number(n) + 1))
let failed = 0
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`) }

const file = Buffer.alloc(6 * 1024 * 1024, 7)
const sha512 = createHash('sha512').update(file).digest('base64')
let offer = next
let broken = false
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/latest.yml')) return res.end(`version: ${offer}\nfiles:\n  - url: Setup.exe\n    sha512: ${broken ? 'AAAA' : sha512}\n    size: ${file.length}\npath: Setup.exe\nsha512: ${broken ? 'AAAA' : sha512}\nreleaseDate: '2026-12-26T00:00:00.000Z'\n`)
  if (!req.url.startsWith('/Setup.exe') || req.url.includes('blockmap')) { res.statusCode = 404; return res.end() }
  res.setHeader('Content-Length', file.length)
  let at = 0
  const send = () => { if (at >= file.length) return res.end(); res.write(file.subarray(at, at += 512 * 1024)); setTimeout(send, 150) }
  send()
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))

fs.mkdirSync(ART, { recursive: true })
const db = path.join(ART, 'update.db').replace(/\\/g, '/')
const userData = path.join(ART, 'update-user-data')
fs.rmSync(db, { force: true })
const config = path.join(ART, 'update-config.yml')
fs.writeFileSync(config, `provider: generic\nurl: http://127.0.0.1:${server.address().port}/\nupdaterCacheDirName: superreel-qa-updater\n`)
const startupLog = () => fs.readFileSync(path.join(userData, 'logs', 'startup.log'), 'utf8')
fs.rmSync(path.join(userData, 'logs'), { recursive: true, force: true })
const env = { ...process.env, DATABASE_URL: `file:${db}`, SUPERREEL_USER_DATA_DIR: userData, SUPERREEL_UPDATE_CONFIG: config }
delete env.ELECTRON_RUN_AS_NODE
execSync('npx prisma migrate deploy', { env, stdio: 'ignore' })

const open = async () => {
  const app = await _electron.launch({ executablePath: createRequire(import.meta.url)('electron'), args: ['.', `--user-data-dir=${userData}`], env })
  const page = await app.firstWindow()
  page.setDefaultTimeout(20_000)
  await page.getByRole('heading', { level: 1 }).waitFor()
  return { app, page }
}
let run
try {
  // Same version: no bar.
  offer = current
  run = await open()
  check('the menu shows the version', (await run.page.getByTestId('app-version').innerText()) === `Version ${current}`)
  await run.page.waitForTimeout(2000)
  check('no bar when the app is up to date', await run.page.getByTestId('update-bar').count() === 0)
  await run.page.getByRole('link', { name: 'Settings' }).click()
  await run.page.getByText('You have the latest version.').waitFor()
  offer = next
  await run.page.getByTestId('update-check').click()
  await run.page.getByTestId('update-bar').waitFor()
  check('Check for updates in Settings finds the new version', true, await run.page.getByTestId('update-status').innerText())
  await run.page.getByRole('link', { name: 'Dashboard' }).click()
  await run.page.screenshot({ path: path.join(ART, 'update-bar.png') })

  // A file that does not match its published checksum must be refused.
  broken = true
  await run.page.getByRole('button', { name: 'Hide until' }).click()
  check('the bar can be hidden', await run.page.getByTestId('update-bar').count() === 0)
  await run.app.close()
  run = await open()
  await run.page.getByTestId('update-now').click()
  await run.page.getByText('could not be downloaded').waitFor()
  check('a damaged or changed file is refused', await run.page.getByTestId('update-now').innerText() === 'Try again' && /checksum mismatch/i.test(startupLog()))
  await run.page.screenshot({ path: path.join(ART, 'update-error.png') })
  await run.app.close()

  // The real path, with the installer itself replaced by a note.
  broken = false
  run = await open()
  await run.app.evaluate(() => {
    const { autoUpdater } = process.getBuiltinModule('node:module').createRequire(process.cwd() + '/package.json')('electron-updater')
    autoUpdater.quitAndInstall = (...args) => { globalThis.installCall = args }
  })
  await run.page.getByTestId('update-now').click()
  await run.page.waitForFunction(() => { const n = Number(document.querySelector('[data-testid="update-bar"] [role="progressbar"]')?.getAttribute('aria-valuenow')); return n > 10 && n < 100 })
  await run.page.screenshot({ path: path.join(ART, 'update-download.png') })
  check('download progress is shown', true)
  await run.page.getByText(`Installing SuperReel ${next}`).waitFor()
  let call
  for (let i = 0; i < 40 && !call; i++) { await new Promise((r) => setTimeout(r, 250)); call = await run.app.evaluate(() => globalThis.installCall) }
  check('it installs quietly and opens again', JSON.stringify(call) === '[true,true]' && startupLog().includes(`Installing update ${next}`))
  const alive = await fetch('http://127.0.0.1:4310/api/health').then(() => true, () => false)
  check('work was saved and stopped before installing', !alive)
} catch (error) {
  check('run completed', false, String(error.message).slice(0, 500))
} finally {
  await run?.app.evaluate(({ app }) => app.exit(0)).catch(() => {})
  server.close()
  console.log(`RESULT ${failed ? `${failed} failed` : 'all passed'}`)
  process.exit(failed ? 1 : 0)
}
