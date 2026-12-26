import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { PrismaClient } from '@prisma/client'

/**
 * Applies prisma/migrations to the user's database without the Prisma CLI.
 * Each migration and its ledger row are one transaction: after a crash or power
 * cut a migration is either fully there or not there at all.
 */
type Db = Pick<PrismaClient, '$executeRawUnsafe' | '$queryRawUnsafe'>

const BACKUPS_TO_KEEP = 5
const LEDGER = '_prisma_migrations'

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

function splitSqlStatements(sql: string): string[] {
  // Prisma's SQLite migrations have no triggers, so a semicolon at a line end closes a statement.
  return sql
    .split(/;\s*(?:\r?\n|$)/g)
    .map((s) => s.split(/\r?\n/).filter((line) => !line.trim().startsWith('--')).join('\n').trim())
    .filter(Boolean)
}

async function names(db: Db, type: 'table' | 'index'): Promise<Set<string>> {
  const rows = await db.$queryRawUnsafe<Array<{ name: string }>>(
    `SELECT name FROM sqlite_master WHERE type=? AND name NOT LIKE 'sqlite_%' AND name != '${LEDGER}'`, type)
  return new Set(rows.map((r) => r.name))
}

/** True only when every table, column and index the migration creates is present. */
async function isAlreadyApplied(db: Db, statements: string[]): Promise<boolean> {
  const indexes = await names(db, 'index')
  const wanted = new Map<string, string[]>()
  const want = (table: string, columns: string[]) => {
    const real = table.replace(/^new_/, '')
    wanted.set(real, [...(wanted.get(real) || []), ...columns])
  }
  for (const sql of statements) {
    const index = sql.match(/^CREATE\s+(?:UNIQUE\s+)?INDEX\s+"([^"]+)"/i)
    if (index && !indexes.has(index[1])) return false
    const table = sql.match(/^CREATE\s+TABLE\s+"([^"]+)"/i)
    if (table) want(table[1], [...sql.matchAll(/^\s+"([^"]+)"\s/gm)].map((m) => m[1]))
    const added = sql.match(/^ALTER\s+TABLE\s+"([^"]+)"\s+ADD\s+COLUMN\s+"([^"]+)"/i)
    if (added) want(added[1], [added[2]])
  }
  for (const [table, columns] of wanted) {
    const rows = await db.$queryRawUnsafe<Array<{ name: string }>>(`PRAGMA table_info(${quoteIdent(table)})`)
    const present = new Set(rows.map((r) => r.name))
    if (!present.size || columns.some((c) => !present.has(c))) return false
  }
  return true
}

async function recordApplied(db: Db, name: string, sql: string, steps: number, note: string | null): Promise<void> {
  // Replaces the unfinished row that older versions left behind after a failure.
  await db.$executeRawUnsafe(`DELETE FROM "${LEDGER}" WHERE migration_name=? AND finished_at IS NULL`, name)
  await db.$executeRawUnsafe(
    `INSERT INTO "${LEDGER}" ("id","checksum","finished_at","migration_name","logs","rolled_back_at","started_at","applied_steps_count")
     VALUES (?, ?, CURRENT_TIMESTAMP, ?, ?, NULL, CURRENT_TIMESTAMP, ?)`,
    crypto.randomUUID(), crypto.createHash('sha256').update(sql).digest('hex'), name, note, steps)
}

/** VACUUM INTO writes one complete file, also while the database is in WAL mode. */
async function backup(db: Db, databasePath: string): Promise<string> {
  const target = `${databasePath}.backup-${new Date().toISOString().replace(/[:.]/g, '-')}`
  await db.$executeRawUnsafe(`VACUUM INTO '${target.replace(/'/g, "''")}'`)

  const dir = path.dirname(databasePath)
  const prefix = `${path.basename(databasePath)}.backup-`
  const mine = fs.readdirSync(dir).filter((f) => f.startsWith(prefix) && /^\d{4}-\d{2}-\d{2}T[\d-]+Z(-wal|-shm|-journal)?$/.test(f.slice(prefix.length)))
  const keep = new Set(mine.map((f) => f.replace(/-(wal|shm|journal)$/, '')).sort().reverse().filter((f, i, all) => all.indexOf(f) === i).slice(0, BACKUPS_TO_KEEP))
  for (const file of mine) {
    if (!keep.has(file.replace(/-(wal|shm|journal)$/, ''))) fs.rmSync(path.join(dir, file), { force: true })
  }
  return target
}

export async function runMigrations(options: { databaseUrl: string; databasePath: string; migrationsDir: string }): Promise<string[]> {
  const { databaseUrl, databasePath, migrationsDir } = options
  if (!fs.existsSync(migrationsDir)) throw new Error(`Migrations directory not found: ${migrationsDir}`)
  const all = fs.readdirSync(migrationsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()
  if (!all.length) throw new Error(`No Prisma migrations found in ${migrationsDir}`)

  // PRAGMA foreign_keys belongs to one connection, so this client may only have one.
  const separator = databaseUrl.includes('?') ? '&' : '?'
  const client = new PrismaClient({ datasources: { db: { url: `${databaseUrl}${separator}connection_limit=1` } }, log: ['error'] })
  try {
    await client.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "${LEDGER}" (
        "id" TEXT PRIMARY KEY NOT NULL,
        "checksum" TEXT NOT NULL,
        "finished_at" DATETIME,
        "migration_name" TEXT NOT NULL,
        "logs" TEXT,
        "rolled_back_at" DATETIME,
        "started_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "applied_steps_count" INTEGER NOT NULL DEFAULT 0
      )`)
    const ledger = await client.$queryRawUnsafe<Array<{ migration_name: string }>>(
      `SELECT migration_name FROM "${LEDGER}" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`)
    const applied = new Set(ledger.map((r) => r.migration_name))
    const pending = all.filter((name) => !applied.has(name))
    if (!pending.length) return []

    const hasData = (await names(client, 'table')).size > 0
    const backupPath = hasData ? await backup(client, databasePath) : null
    if (backupPath) console.log('[db] Backup created before migration:', backupPath)

    // Prisma rebuilds tables by copy, drop and rename; with this on, the drop would delete child rows.
    await client.$executeRawUnsafe('PRAGMA foreign_keys=OFF')
    for (const name of pending) {
      const sql = fs.readFileSync(path.join(migrationsDir, name, 'migration.sql'), 'utf8')
      const statements = splitSqlStatements(sql).filter((s) => !/^PRAGMA\s+(defer_)?foreign_keys/i.test(s))
      // A database made without a ledger (old development builds) is recognised by its schema.
      if (hasData && !applied.size && await isAlreadyApplied(client, statements)) {
        await recordApplied(client, name, sql, 0, 'baselined-existing-schema')
        console.log(`[db] Baselined existing migration ${name}`)
        continue
      }
      try {
        await client.$transaction(async (tx) => {
          for (const statement of statements) await tx.$executeRawUnsafe(statement)
          const broken = await tx.$queryRawUnsafe<unknown[]>('PRAGMA foreign_key_check')
          if (broken.length) throw new Error(`${broken.length} row(s) would lose their related record.`)
          await recordApplied(tx, name, sql, statements.length, null)
        }, { maxWait: 10_000, timeout: 120_000 })
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        throw new Error(`The database update "${name}" failed and was undone. Your data was not changed.` +
          `${backupPath ? ` A backup is at ${backupPath}.` : ''}\n\n${reason}`)
      }
      console.log(`[db] Applied migration ${name}`)
    }
    return pending
  } finally {
    await client.$disconnect()
  }
}
