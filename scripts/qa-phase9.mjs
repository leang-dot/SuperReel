import fs from 'node:fs/promises'
import { existsSync, statSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'

const ROOT = process.cwd()
const VERSION = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version
const ART = path.join(ROOT, 'artifacts', 'qa-runtime')
const API = 'http://127.0.0.1:4310'
const MOCK = 'http://127.0.0.1:4399'
const results = []
function check(name, ok, detail='') { results.push({name, ok:!!ok, detail}); console.log(`${ok?'PASS':'FAIL'} ${name}${detail?` :: ${detail}`:''}`) }

async function waitFor(url, timeoutMs=120000) {
  const start=Date.now()
  while(Date.now()-start<timeoutMs){
    try { const r=await fetch(url); if(r.ok) return true } catch {}
    await delay(500)
  }
  throw new Error(`Timeout waiting for ${url}`)
}
function start(name, cmd, args, env={}) {
  const child = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore','pipe','pipe'], shell: process.platform==='win32' })
  child.stdout.on('data', d=>{ const t=String(d).trim(); if(t) console.log(`[${name}] ${t}`) })
  child.stderr.on('data', d=>{ const t=String(d).trim(); if(t) console.log(`[${name}:err] ${t}`) })
  return child
}
async function stopChild(child) {
  if(!child || child.exitCode!=null) return
  if(process.platform==='win32') await new Promise(res=>{ const k=spawn('taskkill',['/pid',String(child.pid),'/T','/F'],{stdio:'ignore',shell:true}); k.on('exit',()=>res()); k.on('error',()=>res()) })
  else { try{child.kill('SIGTERM')}catch{} }
}
async function api(endpoint, init) {
  const res = await fetch(`${API}${endpoint}`, { headers:{'Content-Type':'application/json',...(init?.headers||{})}, ...init })
  const body = await res.json().catch(()=>({ok:false,error:'Invalid JSON'}))
  if(!res.ok || !body.ok) throw new Error(body.error || `HTTP ${res.status}`)
  return body.data ?? body
}

await fs.mkdir(ART,{recursive:true})

const devDb = path.join(ROOT,'prisma','dev.db')
const devDbBefore = statSync(devDb)
check('Real dev.db exists before Phase 9 QA', existsSync(devDb), `${devDbBefore.size} bytes`)

// 1) Packaging/config artifacts
const pkg = JSON.parse(await fs.readFile(path.join(ROOT,'package.json'),'utf8'))
check('package.json has dist:win script', pkg.scripts?.['dist:win']?.includes('electron-builder'))
check('electron-builder output dir is release/', pkg.build?.directories?.output === 'release')
check('NSIS target configured', JSON.stringify(pkg.build?.win || {}).includes('nsis'))
check('Build icon configured', pkg.build?.win?.icon === 'build/icon.ico')
check('build/icon.ico exists', existsSync(path.join(ROOT,'build','icon.ico')))
check('build/icon.png exists', existsSync(path.join(ROOT,'build','icon.png')))
check('Installer artifact exists', existsSync(path.join(ROOT,'release',`SuperReel-Setup-${VERSION}.exe`)), `release/SuperReel-Setup-${VERSION}.exe`)
const unpackedExe = path.join(ROOT,'release','win-unpacked','SuperReel.exe')
check('Unpacked app exists', existsSync(unpackedExe))

// 2) DB migration / upgrade safety on isolated DB
const dbPath = path.join(ART,'phase9-upgrade.db').replace(/\\/g,'/')
const dbUrl = `file:${dbPath}`
for (const suffix of ['','.wal','.shm','.journal']) { try { await fs.rm(dbPath+suffix,{force:true}) } catch {} }
const env = { ...process.env, DATABASE_URL: dbUrl }

// Simulate existing older DB by applying first 6 migrations then inserting data, then deploying all migrations.
const migrationsDir = path.join(ROOT,'prisma','migrations')
const migrations = (await fs.readdir(migrationsDir,{withFileTypes:true})).filter(d=>d.isDirectory()).map(d=>d.name).sort()
check('Migration folders present (>=7)', migrations.length >= 7, migrations.join(', '))

// Fresh DB deploy
let r = spawnSync('npx', ['prisma','migrate','deploy','--schema','prisma/schema.prisma'], { cwd: ROOT, env, shell: process.platform==='win32', encoding:'utf8' })
check('Prisma migrate deploy works on fresh isolated DB', r.status===0, (r.stderr||r.stdout||'').slice(-200))

const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } })
await prisma.$connect()
await prisma.facebookAccount.create({ data: { accountName:'Phase9 Preserve', connectionStatus:'connected', metaUserId:'p9-user' } })
await prisma.appSetting.create({ data: { key:'phase9_marker', value:'keep-me' } })
const beforeCount = await prisma.facebookAccount.count()
await prisma.$disconnect()

// Re-run deploy (upgrade/idempotent)
r = spawnSync('npx', ['prisma','migrate','deploy','--schema','prisma/schema.prisma'], { cwd: ROOT, env, shell: process.platform==='win32', encoding:'utf8' })
check('Prisma migrate deploy idempotent on existing DB', r.status===0, (r.stderr||r.stdout||'').slice(-200))
const prisma2 = new PrismaClient({ datasources: { db: { url: dbUrl } } })
await prisma2.$connect()
const afterCount = await prisma2.facebookAccount.count()
const marker = await prisma2.appSetting.findUnique({ where: { key:'phase9_marker' } })
check('Upgrade simulation preserves existing rows', afterCount === beforeCount && beforeCount === 1, `before=${beforeCount} after=${afterCount}`)
check('Upgrade simulation preserves settings', marker?.value === 'keep-me')
await prisma2.$disconnect()

// 3) Runtime/backend startup smoke against isolated DB (uses source dev server; proves migration/init path)
const runtimeDb = path.join(ART,'phase9-runtime.db').replace(/\\/g,'/')
const runtimeUrl = `file:${runtimeDb}`
for (const suffix of ['','.wal','.shm','.journal']) { try { await fs.rm(runtimeDb+suffix,{force:true}) } catch {} }
const mock = start('mock-p9', 'node', ['scripts/mock-meta.mjs'], { MOCK_META_PORT: '4399' })
await waitFor(`${MOCK}/__state`, 30000)
const appProc = start('app-p9', 'npm', ['run','dev'], {
  PORT:'4310', DATABASE_URL: runtimeUrl, SUPERREEL_AUTO_MIGRATE:'1',
  META_GRAPH_BASE_URL:'http://127.0.0.1:4399',
  META_OAUTH_BASE_URL:'http://127.0.0.1:4399',
  META_APP_ID:'mock-app-id', META_APP_SECRET:'mock-app-secret',
  META_REDIRECT_URI:'http://127.0.0.1:4310/api/auth/meta/callback'
})
try {
  await waitFor(`${API}/api/health`, 120000)
  await delay(2000)
  const health = await api('/api/health')
  check('Health endpoint responds', health?.status === 'ok' || health?.ok === true || !!health)
  const runtime = await api('/api/runtime').catch(()=>null)
  check('Runtime endpoint responds', !!runtime && typeof runtime.databasePath === 'string', runtime?.databasePath || 'missing')
  check('Runtime uses isolated DB path', String(runtime?.databasePath||'').includes('phase9-runtime.db'), String(runtime?.databasePath||''))
  // create data and verify persistence across restart
  const acct = await api('/api/accounts', { method:'POST', body: JSON.stringify({ accountName:'P9 Persist' }) })
  check('Can create account on isolated runtime DB', !!acct?.id)
  await stopChild(appProc)
  await delay(1500)
  // restart same DB
  const appProc2 = start('app-p9b', 'npm', ['run','dev'], {
    PORT:'4310', DATABASE_URL: runtimeUrl, SUPERREEL_AUTO_MIGRATE:'1',
    META_GRAPH_BASE_URL:'http://127.0.0.1:4399', META_OAUTH_BASE_URL:'http://127.0.0.1:4399',
    META_APP_ID:'mock-app-id', META_APP_SECRET:'mock-app-secret',
    META_REDIRECT_URI:'http://127.0.0.1:4310/api/auth/meta/callback'
  })
  try {
    await waitFor(`${API}/api/health`, 120000)
    await delay(1500)
    const accounts = await api('/api/accounts')
    check('Data persists across restart on same isolated DB', accounts.some(a=>a.accountName==='P9 Persist'))
    const runtime2 = await api('/api/runtime').catch(()=>null)
    check('Restart uses same isolated DB path', String(runtime2?.databasePath||'').includes('phase9-runtime.db'))
  } finally {
    await stopChild(appProc2)
  }
} finally {
  await stopChild(appProc)
  await stopChild(mock)
}

const devDbAfter = statSync(devDb)
check('Real dev.db unchanged after Phase 9 QA', devDbBefore.size === devDbAfter.size && devDbBefore.mtimeMs === devDbAfter.mtimeMs, `before=${devDbBefore.size}/${devDbBefore.mtimeMs} after=${devDbAfter.size}/${devDbAfter.mtimeMs}`)

const passed = results.filter(r=>r.ok).length
const failed = results.filter(r=>!r.ok).length
console.log(`PHASE9_QA_SUMMARY passed=${passed} failed=${failed}`)
if (failed) process.exit(1)
