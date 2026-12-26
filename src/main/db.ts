import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { app } from 'electron'
import { PrismaClient } from '@prisma/client'
import { getRuntimePaths } from './runtimePaths'

let prisma: PrismaClient | null = null
let initPromise: Promise<PrismaClient> | null = null

function ensureDir(dir: string) {
  fs.mkdirSync(dir, { recursive: true })
}

function quoteIdent(name: string) {
  return '"' + name.replace(/"/g, '""') + '"'
}

function checksum(content: string): string {
  return crypto.createHash('sha256').update(content).digest('hex')
}

function backupDatabase(databasePath: string): string | null {
  if (!fs.existsSync(databasePath)) return null
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backupPath = `${databasePath}.backup-${stamp}`
  fs.copyFileSync(databasePath, backupPath)
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const src = databasePath + suffix
    if (fs.existsSync(src)) fs.copyFileSync(src, backupPath + suffix)
  }
  return backupPath
}

function resolveMigrationsDir(): string {
  const dir = getRuntimePaths().migrationsDir
  if (!fs.existsSync(dir)) {
    throw new Error(`Migrations directory not found: ${dir}`)
  }
  return dir
}

function listMigrationDirs(migrationsDir: string): string[] {
  return fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
}

function readMigrationSql(migrationsDir: string, name: string): string {
  const file = path.join(migrationsDir, name, 'migration.sql')
  return fs.readFileSync(file, 'utf8')
}

function splitSqlStatements(sql: string): string[] {
  // Prisma migration SQL is simple (no stored procedures). Split on semicolons.
  // Keep statements that contain non-comment SQL.
  const out: string[] = []
  for (const raw of sql.split(/;\s*(?:\r?\n|$)/g)) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    // Skip pure comment blocks
    const withoutComments = trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('--'))
      .join('\n')
      .trim()
    if (!withoutComments) continue
    out.push(trimmed)
  }
  return out
}

async function ensureMigrationsTable(client: PrismaClient) {
  await client.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
      "id" TEXT PRIMARY KEY NOT NULL,
      "checksum" TEXT NOT NULL,
      "finished_at" DATETIME,
      "migration_name" TEXT NOT NULL,
      "logs" TEXT,
      "rolled_back_at" DATETIME,
      "started_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "applied_steps_count" INTEGER NOT NULL DEFAULT 0
    );
  `)
}

async function tableExists(client: PrismaClient, table: string): Promise<boolean> {
  const rows = await client.$queryRawUnsafe<Array<{ name: string }>>(
    `SELECT name FROM sqlite_master WHERE type='table' AND name=? LIMIT 1`,
    table
  )
  return rows.length > 0
}

async function columnExists(client: PrismaClient, table: string, column: string): Promise<boolean> {
  try {
    const rows = await client.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(${quoteIdent(table)})`)
    return rows.some((r) => r.name === column)
  } catch {
    return false
  }
}

async function hasAnyUserTables(client: PrismaClient): Promise<boolean> {
  const rows = await client.$queryRawUnsafe<Array<{ name: string }>>(
    `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name != '_prisma_migrations' LIMIT 1`
  )
  return rows.length > 0
}

async function getAppliedMigrations(client: PrismaClient): Promise<Set<string>> {
  await ensureMigrationsTable(client)
  const rows = await client.$queryRawUnsafe<Array<{ migration_name: string; finished_at: string | null; rolled_back_at: string | null }>>(
    `SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations"`
  )
  return new Set(rows.filter((r) => r.finished_at && !r.rolled_back_at).map((r) => r.migration_name))
}

async function migrationLooksApplied(client: PrismaClient, name: string): Promise<boolean> {
  // Conservative fingerprints: only return true when the schema change is actually present.
  if (name.includes('init')) {
    return (await tableExists(client, 'FacebookAccount')) && (await tableExists(client, 'MediaFile')) && (await tableExists(client, 'BrowserTab')) && (await tableExists(client, 'AppSetting'))
  }
  if (name.includes('phase2_oauth')) {
    return (await tableExists(client, 'OAuthState')) && (await columnExists(client, 'FacebookAccount', 'lastErrorMessage')) && (await columnExists(client, 'FacebookPage', 'isSelected'))
  }
  if (name.includes('phase3_browser_tabs')) {
    return (await columnExists(client, 'BrowserSession', 'profilePath')) && (await columnExists(client, 'BrowserTab', 'active'))
  }
  if (name.includes('phase5_publishing_queue')) {
    return (await tableExists(client, 'PublishJob')) && (await tableExists(client, 'PublishJobItem')) && (await tableExists(client, 'PublishingHistory'))
  }
  if (name.includes('phase6_scheduler')) {
    return (await columnExists(client, 'PublishJob', 'lockedAt')) && (await columnExists(client, 'PublishJob', 'scheduledBy'))
  }
  if (name.includes('phase7_automation')) {
    return (await tableExists(client, 'AutomationTaskExecution')) && (await tableExists(client, 'AutomationNotification')) && (await columnExists(client, 'AutomationTask', 'mode'))
  }
  if (name.includes('phase8_analytics')) {
    return (await tableExists(client, 'PageInsightSnapshot')) && (await tableExists(client, 'AnalyticsSyncState')) && (await columnExists(client, 'PageInsightSnapshot', 'metric'))
  }
  try {
    const sql = readMigrationSql(resolveMigrationsDir(), name)
    const m = sql.match(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?([A-Za-z0-9_]+)["`]?/i)
    if (m?.[1]) return await tableExists(client, m[1])
  } catch {}
  return false
}

async function markMigrationApplied(client: PrismaClient, migrationName: string, sql: string, note?: string) {
  const id = crypto.randomUUID()
  await client.$executeRawUnsafe(
    `INSERT INTO "_prisma_migrations" ("id","checksum","finished_at","migration_name","logs","rolled_back_at","started_at","applied_steps_count")
     VALUES (?, ?, CURRENT_TIMESTAMP, ?, ?, NULL, CURRENT_TIMESTAMP, ?)`,
    id,
    checksum(sql),
    migrationName,
    note ?? null,
    note ? 0 : 1
  )
}

async function markMigrationFinished(client: PrismaClient, migrationName: string, sql: string, appliedSteps: number) {
  await client.$executeRawUnsafe(
    `UPDATE "_prisma_migrations" SET checksum=?, finished_at=CURRENT_TIMESTAMP, rolled_back_at=NULL, logs=NULL, applied_steps_count=? WHERE migration_name=?`,
    checksum(sql),
    appliedSteps,
    migrationName
  )
}

async function ensureMigrationRow(client: PrismaClient, migrationName: string, sql: string) {
  const rows = await client.$queryRawUnsafe<Array<{ id: string }>>(
    `SELECT id FROM "_prisma_migrations" WHERE migration_name=? LIMIT 1`,
    migrationName
  )
  if (rows.length) return
  await client.$executeRawUnsafe(
    `INSERT INTO "_prisma_migrations" ("id","checksum","finished_at","migration_name","logs","rolled_back_at","started_at","applied_steps_count")
     VALUES (?, ?, NULL, ?, NULL, NULL, CURRENT_TIMESTAMP, 0)`,
    crypto.randomUUID(),
    checksum(sql),
    migrationName
  )
}

async function applyMigrationSql(client: PrismaClient, migrationName: string, sql: string) {
  const statements = splitSqlStatements(sql)
  await ensureMigrationRow(client, migrationName, sql)
  try {
    for (const statement of statements) {
      await client.$executeRawUnsafe(statement)
    }
    await markMigrationFinished(client, migrationName, sql, statements.length)
    console.log(`[db] Applied migration ${migrationName}`)
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    await client.$executeRawUnsafe(
      `UPDATE "_prisma_migrations" SET logs=? WHERE migration_name=?`,
      msg.slice(0, 4000),
      migrationName
    ).catch(() => undefined)
    throw new Error(`Migration ${migrationName} failed: ${msg}`)
  }
}

async function applyMigrationsWithBuiltInRunner(client: PrismaClient): Promise<void> {
  const dir = resolveMigrationsDir()
  const names = listMigrationDirs(dir)
  if (!names.length) throw new Error(`No Prisma migrations found in ${dir}`)

  await ensureMigrationsTable(client)
  const applied = await getAppliedMigrations(client)
  const hasUserTables = await hasAnyUserTables(client)

  for (const name of names) {
    if (applied.has(name)) continue
    const sql = readMigrationSql(dir, name)
    const looksApplied = await migrationLooksApplied(client, name)

    if (looksApplied) {
      await markMigrationApplied(client, name, sql, 'baselined-existing-schema')
      console.log(`[db] Baselined existing migration ${name}`)
      continue
    }

    if (hasUserTables && name.includes('init') && (await tableExists(client, 'FacebookAccount'))) {
      // Safety: never re-run init on a DB that already has user tables; baseline only if fingerprint said applied.
      // If fingerprint did not match, this is unexpected drift.
      throw new Error(
        `Database has existing tables but migration ${name} is not safely applicable. ` +
          `Automatic reset is disabled to protect data. Please back up the database and resolve schema drift manually.`
      )
    }

    // For non-init migrations, if DB has user tables but fingerprint doesn't match,
    // we still attempt to apply the SQL. The SQL may fail safely (e.g. duplicate column) and we surface a clear error.
    await applyMigrationSql(client, name, sql)
  }
}

async function migrateDatabase(client: PrismaClient, dbPath: string): Promise<void> {
  const backup = backupDatabase(dbPath)
  if (backup) console.log('[db] Backup created before migration:', backup)
  await applyMigrationsWithBuiltInRunner(client)
}

export function getDatabaseUrl(): string {
  const paths = getRuntimePaths()
  // In development, allow explicit DATABASE_URL override for QA/scripts.
  if (!app.isPackaged && process.env.DATABASE_URL) return process.env.DATABASE_URL
  // In packaged app, always use managed user-data DB unless an explicit override is provided for support/testing.
  if (app.isPackaged && process.env.SUPERREEL_ALLOW_DB_OVERRIDE === '1' && process.env.DATABASE_URL) {
    return process.env.DATABASE_URL
  }
  return paths.databaseUrl
}

export function getDatabasePath(): string {
  const url = getDatabaseUrl()
  if (url.startsWith('file:')) return url.slice('file:'.length)
  return getRuntimePaths().databasePath
}

export function getDb(): PrismaClient {
  if (!prisma) {
    const url = getDatabaseUrl()
    process.env.DATABASE_URL = url
    prisma = new PrismaClient({
      log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error']
    })
  }
  return prisma
}

export async function initializeDatabase(): Promise<PrismaClient> {
  if (prisma && initPromise) return initPromise
  const client = getDb()
  if (!initPromise) {
    initPromise = (async () => {
      const paths = getRuntimePaths()
      const dbPath = getDatabasePath()
      ensureDir(path.dirname(dbPath))
      console.log('[db] Mode:', paths.mode)
      console.log('[db] Database path:', dbPath)
      await client.$connect()
      await client.$queryRawUnsafe('PRAGMA journal_mode=WAL;')
      await client.$queryRawUnsafe('PRAGMA foreign_keys=ON;')

      const autoMigrate = process.env.SUPERREEL_AUTO_MIGRATE === '1'
      const isQaOrTempDb = /artifacts[\\/]qa-runtime|superreel-qa|phase\d+|[\\/]temp[\\/]/i.test(dbPath)
      // Packaged: always migrate safely (with backup). Dev: migrate only when explicitly requested or using an isolated QA/temp DB.
      const shouldMigrate = app.isPackaged || autoMigrate || isQaOrTempDb
      if (shouldMigrate) {
        await migrateDatabase(client, dbPath)
      } else {
        console.log('[db] Dev default DB detected; skipping automatic migration (set SUPERREEL_AUTO_MIGRATE=1 to enable).')
      }
      return client
    })().catch((error) => {
      initPromise = null
      throw error
    })
  }
  return initPromise
}

export async function disconnectDb(): Promise<void> {
  if (prisma) {
    await prisma.$disconnect()
    prisma = null
    initPromise = null
  }
}
