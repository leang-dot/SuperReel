import fs from 'fs'
import path from 'path'
import { app } from 'electron'

export type RuntimePaths = {
  mode: 'development' | 'packaged'
  userDataDir: string
  dataDir: string
  databasePath: string
  databaseUrl: string
  mediaRoot: string
  browserProfilesRoot: string
  logsDir: string
  migrationsDir: string
  prismaSchemaPath: string
  prismaExecutablePath: string
  prismaQueryEnginePath: string
}

function ensureDir(dir: string) {
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function firstExisting(paths: string[]): string | null {
  for (const p of paths) {
    try { if (p && fs.existsSync(p)) return p } catch {}
  }
  return null
}

export function getRuntimePaths(): RuntimePaths {
  const packaged = app.isPackaged
  const overrideUserData = process.env.SUPERREEL_USER_DATA_DIR?.trim()
  const userDataDir = overrideUserData ? path.resolve(overrideUserData) : app.getPath('userData')
  const dataDir = packaged ? ensureDir(path.join(userDataDir, 'data')) : ensureDir(path.join(process.cwd(), 'prisma'))
  const databasePath = packaged ? path.join(dataDir, 'superreel.db') : path.join(process.cwd(), 'prisma', 'dev.db')
  const mediaRoot = packaged ? ensureDir(path.join(userDataDir, 'Media')) : ensureDir(path.join(process.cwd(), 'Media'))
  const browserProfilesRoot = packaged ? ensureDir(path.join(userDataDir, 'BrowserProfiles')) : ensureDir(path.join(process.cwd(), 'BrowserProfiles'))
  const logsDir = ensureDir(path.join(userDataDir, 'logs'))

  // Prisma CLI/schema locations differ in dev vs packaged (extraResources copies prisma/ to resources/prisma)
  const migrationsDir =
    firstExisting([
      path.join(process.resourcesPath || '', 'prisma', 'migrations'),
      path.join(process.cwd(), 'prisma', 'migrations'),
      path.join(app.getAppPath(), 'prisma', 'migrations')
    ]) || path.join(process.cwd(), 'prisma', 'migrations')

  const prismaSchemaPath =
    firstExisting([
      path.join(process.resourcesPath || '', 'prisma', 'schema.prisma'),
      path.join(process.cwd(), 'prisma', 'schema.prisma'),
      path.join(app.getAppPath(), 'prisma', 'schema.prisma')
    ]) || path.join(process.cwd(), 'prisma', 'schema.prisma')

  // Prisma v5 CLI is a JS entry (node_modules/prisma/build/index.js). In packaged builds we prefer the unpacked copy.
  const prismaExecutablePath =
    firstExisting([
      path.join(process.resourcesPath || '', 'app.asar.unpacked', 'node_modules', 'prisma', 'build', 'index.js'),
      path.join(process.resourcesPath || '', 'node_modules', 'prisma', 'build', 'index.js'),
      path.join(app.getAppPath(), 'node_modules', 'prisma', 'build', 'index.js'),
      path.join(process.cwd(), 'node_modules', 'prisma', 'build', 'index.js')
    ]) || path.join(process.cwd(), 'node_modules', 'prisma', 'build', 'index.js')

  const prismaQueryEnginePath =
    firstExisting([
      path.join(process.resourcesPath || '', 'app.asar.unpacked', 'node_modules', '@prisma', 'engines', 'schema-engine-windows.exe'),
      path.join(process.resourcesPath || '', 'node_modules', '@prisma', 'engines', 'schema-engine-windows.exe'),
      path.join(app.getAppPath(), 'node_modules', '@prisma', 'engines', 'schema-engine-windows.exe'),
      path.join(process.cwd(), 'node_modules', '@prisma', 'engines', 'schema-engine-windows.exe')
    ]) || ''

  return {
    mode: packaged ? 'packaged' : 'development',
    userDataDir,
    dataDir,
    databasePath,
    databaseUrl: `file:${databasePath}`,
    mediaRoot,
    browserProfilesRoot,
    logsDir,
    migrationsDir,
    prismaSchemaPath,
    prismaExecutablePath,
    prismaQueryEnginePath
  }
}
