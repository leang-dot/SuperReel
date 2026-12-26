import express from 'express'
import cors from 'cors'
import type { Server } from 'http'
import { getDb, initializeDatabase } from './db'
import { registerRoutes } from './routes'
import { ensureDefaultFolders } from './services/mediaService'
import { logAudit } from './services/auditService'
import { initializeBrowserService, closeAllSessions } from './services/browserService'
import { recoverScheduledJobsOnStartup, startScheduler, stopSchedulerGracefully } from './services/schedulerService'
import { drainPublishing, resumePublishing } from './services/publishService'
import { loadSavedMetaCredentials } from './services/metaCredentialsService'
import { guardHostAndOrigin, requireApiToken } from './apiSecurity'
import { getRuntimePaths } from './runtimePaths'
import fs from 'fs'
import path from 'path'

let server: Server | null = null
let activePort: number | null = null

function isPortInUseError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as any).code === 'EADDRINUSE')
}

async function listen(app: express.Express, port: number): Promise<Server> {
  return await new Promise<Server>((resolve, reject) => {
    const s = app.listen(port, '127.0.0.1', () => resolve(s))
    s.on('error', reject)
  })
}

export async function startBackend(): Promise<number> {
  if (server && activePort) return activePort

  resumePublishing()
  const app = express()
  app.disable('x-powered-by')
  app.use(guardHostAndOrigin)
  app.use(cors({ origin: true, credentials: false })) // Only origins that passed the guard get here.
  app.use('/api', (req, res, next) => requireApiToken(req, res, next))
  app.use(express.json({ limit: '150mb' }))

  // Basic request log (no secrets)
  app.use((req, _res, next) => {
    if (req.path.startsWith('/api')) {
      console.log(`[api] ${req.method} ${req.path}`)
    }
    next()
  })

  registerRoutes(app)

  // Global error handler
  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 500
      ? err.status
      : 500
    if (status >= 500) console.error('[api:error]', err)
    else console.warn('[api:warn]', err?.message || 'Request rejected')
    res.status(status).json({ ok: false, error: err?.message || 'Internal server error' })
  })

  const preferredPort = Number(process.env.PORT || 4310)
  const candidates = [preferredPort, preferredPort + 1, preferredPort + 2, 0]
  let lastError: unknown = null
  for (const port of candidates) {
    try {
      server = await listen(app, port)
      const addr = server.address()
      activePort = typeof addr === 'object' && addr ? addr.port : port
      process.env.SUPERREEL_API_PORT = String(activePort)
      try {
        const runtime = getRuntimePaths()
        fs.mkdirSync(runtime.userDataDir, { recursive: true })
        fs.writeFileSync(path.join(runtime.userDataDir, 'backend-port.txt'), String(activePort), 'utf8')
      } catch {}
      console.log(`[backend] listening on http://127.0.0.1:${activePort}`)
      break
    } catch (err) {
      lastError = err
      if (isPortInUseError(err)) {
        console.warn(`[backend] Port ${port} in use, trying next...`)
        continue
      }
      throw err
    }
  }
  if (!server || !activePort) {
    throw lastError instanceof Error ? lastError : new Error('Failed to start local backend.')
  }

  // Initialize DB and defaults
  try {
    const runtime = getRuntimePaths()
    console.log('[backend] runtime mode:', runtime.mode)
    console.log('[backend] data dir:', runtime.dataDir)
    const db = await initializeDatabase()
    await db.$queryRaw`SELECT 1`
    await loadSavedMetaCredentials().catch((e) => console.error('[meta] saved credentials could not be read', e?.message || e))
    await ensureDefaultFolders()
    await initializeBrowserService()
    const recovered = await recoverScheduledJobsOnStartup().catch((e) => { console.error('[scheduler] recovery error', e); return { recovered: 0, automationRecovered: 0 } as any })
    startScheduler()
    await logAudit({ level: 'info', action: 'app.start', message: 'SuperReel backend started', metadata: { port: activePort, schedulerRecovered: (recovered as any).recovered, automationRecovered: (recovered as any).automationRecovered || 0 } })
  } catch (err) {
    console.error('[backend] init error', err)
    // Never leave a listening local HTTP server behind when DB/service init fails.
    await stopBackend()
    throw err
  }

  return activePort
}

export async function stopBackend(): Promise<void> {
  // Let the Page being uploaded finish, so its result is recorded and it is never posted twice.
  await Promise.all([
    drainPublishing().catch(() => undefined),
    stopSchedulerGracefully(60_000).catch(() => undefined)
  ])
  await closeAllSessions().catch(() => undefined)
  if (server) {
    const current = server
    await new Promise<void>((resolve) => {
      current.close(() => resolve())
      current.closeIdleConnections?.()
    })
    server = null
    activePort = null
  }
}

export function getBackendPort(): number | null {
  if (activePort) return activePort
  if (!server) return null
  const addr = server.address()
  if (typeof addr === 'object' && addr) return addr.port
  return null
}
