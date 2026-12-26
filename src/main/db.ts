import fs from 'fs'
import path from 'path'
import { app } from 'electron'
import { PrismaClient } from '@prisma/client'
import { getRuntimePaths } from './runtimePaths'
import { runMigrations } from './migrations'

let prisma: PrismaClient | null = null
let initPromise: Promise<PrismaClient> | null = null

function ensureDir(dir: string) {
  fs.mkdirSync(dir, { recursive: true })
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
      const autoMigrate = process.env.SUPERREEL_AUTO_MIGRATE === '1'
      const isQaOrTempDb = /artifacts[\\/]qa-runtime|superreel-qa|phase\d+|[\\/]temp[\\/]/i.test(dbPath)
      // Packaged: always migrate safely (with backup). Dev: migrate only when explicitly requested or using an isolated QA/temp DB.
      const shouldMigrate = app.isPackaged || autoMigrate || isQaOrTempDb
      if (shouldMigrate) {
        await runMigrations({ databaseUrl: getDatabaseUrl(), databasePath: dbPath, migrationsDir: paths.migrationsDir })
      } else {
        console.log('[db] Dev default DB detected; skipping automatic migration (set SUPERREEL_AUTO_MIGRATE=1 to enable).')
      }
      await client.$connect()
      await client.$queryRawUnsafe('PRAGMA journal_mode=WAL;')
      await client.$queryRawUnsafe('PRAGMA foreign_keys=ON;')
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
