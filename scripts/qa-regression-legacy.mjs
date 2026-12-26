import { spawn } from 'node:child_process'
import { API, MOCK, ROOT, UI, appEnv, dbUrlFor, migrate, resetDb, seedAccountAndMedia, start, stopChild, waitFor } from './_qa-phase7-harness.mjs'

const args = process.argv.slice(2)
const shouldSeed = args.includes('--seed')
const scripts = args.filter((arg) => arg !== '--seed')
if (!scripts.length) {
  console.error('Usage: node scripts/qa-regression-legacy.mjs [--seed] <npm-script> [more...]')
  process.exit(1)
}

const { dbPath, url: DATABASE_URL } = dbUrlFor('phase1-6-regression.db')
const env = { ...appEnv(DATABASE_URL), SUPERREEL_UI_URL: UI, SUPERREEL_UI: UI }
let mock = null
let app = null
const failures = []

function runScript(name) {
  return new Promise((resolve) => {
    const child = spawn('npm', ['run', name], { cwd: ROOT, env, stdio: 'inherit', shell: process.platform === 'win32' })
    child.on('exit', (code) => resolve(code === 0 ? null : `${name} exited with ${code}`))
    child.on('error', (error) => resolve(`${name}: ${error?.message || error}`))
  })
}

try {
  await resetDb(dbPath)
  await migrate(DATABASE_URL)
  mock = start('mock-regression', 'node', ['scripts/mock-meta.mjs'], { MOCK_META_PORT: '4399' })
  await waitFor(`${MOCK}/__state`, 30_000)
  app = start('app-regression', 'npm', ['run', 'dev'], env)
  await waitFor(`${API}/api/health`, 120_000)
  await waitFor(UI, 120_000)
  if (shouldSeed) await seedAccountAndMedia('Legacy UI Regression')

  for (const name of scripts) {
    const failure = await runScript(name)
    console.log(`[regression] ${name}: ${failure ? 'FAIL' : 'PASS'}`)
    if (failure) failures.push(failure)
  }

  if (failures.length) throw new Error(`Failed legacy QA scripts: ${failures.join('; ')}`)
  console.log(`[regression] ${scripts.length}/${scripts.length} legacy QA scripts passed`)
} catch (error) {
  console.error(`[regression] ${error?.message || error}`)
  process.exitCode = 1
} finally {
  await stopChild(app, 'app-regression')
  await stopChild(mock, 'mock-regression')
}
