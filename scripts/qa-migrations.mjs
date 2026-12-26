// Kills the database update at many points and checks that the next start recovers.
// Uses only temporary databases. Run: npm run qa:migrations
import { build } from 'esbuild'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { PrismaClient } from '@prisma/client'
import { summarize } from './_qa-phase7-harness.mjs'

const ROOT = process.cwd()
const MIGRATIONS = path.join(ROOT, 'prisma', 'migrations')
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok) })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}
const plainLog = console.log
console.log = (...a) => { if (!String(a[0]).startsWith('[db]')) plainLog(...a) }
const slash = (p) => p.replace(/\\/g, '/')
const all = fs.readdirSync(MIGRATIONS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'superreel-migrations-'))
const bundle = path.join(ROOT, 'node_modules', '.cache', 'superreel-qa', 'migrations.mjs')
await build({ entryPoints: [path.join(ROOT, 'src/main/migrations.ts')], outfile: bundle, bundle: true, platform: 'node', format: 'esm', external: ['@prisma/client'], logLevel: 'error' })

// Child mode: exit without any cleanup just before the Nth SQL command, like a power cut.
const childFile = path.join(path.dirname(bundle), 'crash-child.mjs')
fs.writeFileSync(childFile, `
import { PrismaClient } from '@prisma/client'
import { runMigrations } from ${JSON.stringify(pathToFileURL(bundle).href)}
const [db, dir, crashAt] = process.argv.slice(2)
let count = 0
const tick = () => { if (++count === Number(crashAt)) process.kill(process.pid, 'SIGKILL') }
const wrap = (target) => new Proxy(target, { get(t, k) {
  const v = Reflect.get(t, k)
  if (k === '$executeRawUnsafe') return (...a) => { tick(); return v.apply(t, a) }
  if (k === '$transaction') return (fn, o) => v.call(t, (tx) => fn(wrap(tx)), o)
  return typeof v === 'function' ? v.bind(t) : v
} })
const Real = PrismaClient
globalThis.__wrapPrisma = (c) => wrap(c)
await runMigrations({ databaseUrl: 'file:' + db, databasePath: db, migrationsDir: dir })
console.log('COMMANDS ' + count)
`)
// The bundle creates its own client; route it through the crash counter when one is installed.
fs.writeFileSync(bundle, fs.readFileSync(bundle, 'utf8').replace(/const client = new PrismaClient\(([\s\S]*?)\);\n/, (_m, args) =>
  `const rawClient = new PrismaClient(${args});\n  const client = globalThis.__wrapPrisma ? globalThis.__wrapPrisma(rawClient) : rawClient;\n`))
if (!fs.readFileSync(bundle, 'utf8').includes('__wrapPrisma')) throw new Error('Could not install the crash counter.')
const { runMigrations } = await import(pathToFileURL(bundle).href)

const run = (db, dir = MIGRATIONS) => runMigrations({ databaseUrl: `file:${slash(db)}`, databasePath: db, migrationsDir: dir })
const child = (db, crashAt) => new Promise((resolve) => {
  const p = spawn(process.execPath, [childFile, slash(db), MIGRATIONS, String(crashAt)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'] })
  let out = ''
  p.stdout.on('data', (d) => { out += d })
  p.on('exit', () => resolve(Number(out.match(/COMMANDS (\d+)/)?.[1] || 0)))
})
async function withDb(db, fn) {
  const client = new PrismaClient({ datasources: { db: { url: `file:${slash(db)}?connection_limit=1` } } })
  try { return await fn(client) } finally { await client.$disconnect() }
}
const schemaOf = (db) => withDb(db, async (c) => {
  const rows = await c.$queryRawUnsafe(`SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name`)
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex')
})
const copyMigrations = (names, extra) => {
  const dir = fs.mkdtempSync(path.join(work, 'set-'))
  for (const n of names) fs.cpSync(path.join(MIGRATIONS, n), path.join(dir, n), { recursive: true })
  for (const [n, sql] of Object.entries(extra || {})) { fs.mkdirSync(path.join(dir, n)); fs.writeFileSync(path.join(dir, n, 'migration.sql'), sql) }
  return dir
}
const seed = (db) => withDb(db, async (c) => {
  await c.$executeRawUnsafe(`INSERT INTO "FacebookAccount" ("id","accountName","updatedAt") VALUES ('a1','Kept account',CURRENT_TIMESTAMP)`)
  await c.$executeRawUnsafe(`INSERT INTO "FacebookPage" ("id","pageId","pageName","accountId","updatedAt") VALUES ('p1','fb1','Kept page','a1',CURRENT_TIMESTAMP)`)
  await c.$executeRawUnsafe(`INSERT INTO "BrowserSession" ("id","sessionName","accountId","updatedAt") VALUES ('s1','Kept session','a1',CURRENT_TIMESTAMP)`)
  await c.$executeRawUnsafe(`INSERT INTO "BrowserTab" ("id","sessionId","tabName","updatedAt") VALUES ('t1','s1','Kept tab',CURRENT_TIMESTAMP)`)
})

try {
  const fresh = path.join(work, 'fresh.db')
  const applied = await run(fresh)
  const wanted = await schemaOf(fresh)
  check('a new database gets every migration', applied.length === all.length, `${applied.length}/${all.length}`)
  check('starting again changes nothing', (await run(fresh)).length === 0)
  check('no backup is made when nothing is pending', !fs.readdirSync(work).some((f) => f.includes('.backup-')))

  // An early install with data in it, then the update to the current version.
  const old = path.join(work, 'old.db')
  await run(old, copyMigrations(all.slice(0, 1)))
  await seed(old)
  const upgraded = path.join(work, 'upgraded.db')
  fs.copyFileSync(old, upgraded)
  await run(upgraded)
  check('an old install is updated to the same schema', await schemaOf(upgraded) === wanted)
  const kept = await withDb(upgraded, async (c) => [await c.facebookPage.count(), await c.browserSession.count(), await c.browserTab.count()])
  check('table rebuilds keep the related rows', kept.join() === '1,1,1', kept.join())
  check('a backup is made before the update', fs.readdirSync(work).filter((f) => f.startsWith('upgraded.db.backup-')).length === 1)

  // Crash points, spread over the whole update. Four at a time to stay light on the computer.
  const probe = path.join(work, 'probe.db')
  fs.copyFileSync(old, probe)
  const commands = await child(probe, 0)
  const step = Math.max(1, Math.ceil(commands / 40))
  const points = []
  for (let i = 1; i <= commands; i += step) points.push(i)
  let good = 0
  const bad = []
  for (let i = 0; i < points.length; i += 4) {
    await Promise.all(points.slice(i, i + 4).map(async (point) => {
      const db = path.join(work, `crash-${point}.db`)
      fs.copyFileSync(old, db)
      await child(db, point)
      try {
        await run(db)
        const rows = await withDb(db, async (c) => [await c.facebookPage.count(), await c.browserTab.count()])
        if (await schemaOf(db) === wanted && rows.join() === '1,1') good++
        else bad.push(`${point}: wrong schema or rows`)
      } catch (e) { bad.push(`${point}: ${e.message.split('\n')[0]}`) }
    }))
  }
  check('every interrupted update recovers on the next start', good === points.length && commands > 50, `${good}/${points.length} crash points over ${commands} commands ${bad.slice(0, 3).join(' | ')}`)

  // A development database without a ledger is recognised, not rebuilt.
  const noLedger = path.join(work, 'noledger.db')
  fs.copyFileSync(upgraded, noLedger)
  await withDb(noLedger, (c) => c.$executeRawUnsafe('DROP TABLE "_prisma_migrations"'))
  await run(noLedger)
  check('a complete database without a ledger is recognised', await schemaOf(noLedger) === wanted)

  // A broken update must leave the data and schema as they were.
  const failing = path.join(work, 'failing.db')
  fs.copyFileSync(upgraded, failing)
  const before = await schemaOf(failing)
  const error = await run(failing, copyMigrations(all, { '29990101000000_broken': 'CREATE TABLE "Half" ("id" TEXT);\n\nCREATE TABLE "Half" ("id" TEXT);\n' })).then(() => null, (e) => e)
  check('a failing update is undone completely', error && await schemaOf(failing) === before, error?.message.split('\n')[0].slice(0, 90))

  // Only the five newest automatic backups are kept; other files are never touched.
  const many = path.join(work, 'many.db')
  fs.copyFileSync(old, many)
  for (let d = 10; d < 18; d++) fs.writeFileSync(`${many}.backup-2026-01-${d}T00-00-00-000Z`, 'old')
  fs.writeFileSync(`${many}.backup-mine`, 'made by the user')
  await run(many)
  const left = fs.readdirSync(work).filter((f) => f.startsWith('many.db.backup-'))
  check('only five automatic backups are kept', left.length === 6 && left.includes('many.db.backup-mine'), `${left.length} files`)
} finally {
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
summarize(results)
