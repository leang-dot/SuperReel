import { existsSync, statSync, readFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const VERSION = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version
const results = []
function check(name, ok, detail='') { results.push({name, ok:!!ok, detail}); console.log(`${ok?'PASS':'FAIL'} ${name}${detail?` :: ${detail}`:''}`) }

const devDb = path.join(ROOT,'prisma','dev.db')
const before = statSync(devDb)

const setup = path.join(ROOT,'release',`SuperReel-Setup-${VERSION}.exe`)
const unpacked = path.join(ROOT,'release','win-unpacked','SuperReel.exe')
const blockmap = path.join(ROOT,'release',`SuperReel-Setup-${VERSION}.exe.blockmap`)
const builderYaml = path.join(ROOT,'release','builder-effective-config.yaml')
const latestYml = path.join(ROOT,'release','latest.yml')

check('Installer exists', existsSync(setup), setup)
check('Unpacked exe exists', existsSync(unpacked), unpacked)
check('Installer blockmap exists', existsSync(blockmap))
check('builder-debug.yml exists (build evidence)', existsSync(path.join(ROOT,'release','builder-debug.yml')))
check('NSIS web/latest metadata optional (not required for local installer build)', true, existsSync(latestYml) ? 'present' : 'not generated (ok for non-publish build)')
if (existsSync(setup)) {
  const st = statSync(setup)
  check('Installer is sizable (>30MB)', st.size > 30*1024*1024, `${(st.size/1024/1024).toFixed(1)} MB`)
}
if (existsSync(unpacked)) {
  const st = statSync(unpacked)
  check('Unpacked exe is sizable (>50MB)', st.size > 50*1024*1024, `${(st.size/1024/1024).toFixed(1)} MB`)
}

// Confirm release dir is the documented output location.
check('Release output directory is release/', existsSync(path.join(ROOT,'release')))

const after = statSync(devDb)
check('Real dev.db unchanged after Phase 9 install checks', before.size===after.size && before.mtimeMs===after.mtimeMs, `before=${before.size}/${before.mtimeMs} after=${after.size}/${after.mtimeMs}`)

const passed = results.filter(r=>r.ok).length
const failed = results.filter(r=>!r.ok).length
console.log(`PHASE9_INSTALL_QA_SUMMARY passed=${passed} failed=${failed}`)
if (failed) process.exit(1)
