import crypto from 'crypto'
import type { Request, Response, NextFunction } from 'express'

/**
 * The local API can publish to Facebook, so only SuperReel's own window may use it.
 * Requests need: a loopback Host (stops DNS rebinding), a known Origin when one is
 * sent (stops other websites), and a secret that changes on every launch (stops
 * other local programs and opaque "null" origins).
 */
const TOKEN_HEADER = 'x-superreel-token'
const apiToken = process.env.SUPERREEL_API_TOKEN?.trim() || crypto.randomBytes(32).toString('base64url')

/** Reached from the user's own browser after Meta login; protected by single-use state. */
const PUBLIC_PATHS = new Set(['/api/auth/meta/callback', '/api/health'])

/** <img>, <video> and download links cannot send headers, so these GETs accept ?token=. */
const QUERY_TOKEN_PATHS = [/^\/api\/media\/files\/[^/]+\/content$/, /^\/api\/analytics\/export$/]

export function getApiToken(): string {
  return apiToken
}

function sameToken(value: string): boolean {
  const given = Buffer.from(value)
  const expected = Buffer.from(apiToken)
  return given.length === expected.length && crypto.timingSafeEqual(given, expected)
}

function isLoopbackHost(host: string | undefined): boolean {
  return /^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host || '')
}

export function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true
  // Packaged windows load from file://, which browsers report as "null".
  if (origin === 'null' || origin === 'file://') return true
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!devUrl) return false
  try {
    return new URL(devUrl).origin === origin
  } catch {
    return false
  }
}

export function guardHostAndOrigin(req: Request, res: Response, next: NextFunction): void {
  if (!isLoopbackHost(req.headers.host) || !isAllowedOrigin(req.headers.origin)) {
    res.status(403).json({ ok: false, error: 'Request blocked: only the SuperReel window can use this API.' })
    return
  }
  next()
}

export function requireApiToken(req: Request, res: Response, next: NextFunction): void {
  const fullPath = req.baseUrl + req.path
  if (req.method === 'OPTIONS' || PUBLIC_PATHS.has(fullPath)) return next()
  const header = req.headers[TOKEN_HEADER]
  if (typeof header === 'string' && sameToken(header)) return next()
  const query = req.query.token
  if (req.method === 'GET' && typeof query === 'string' && QUERY_TOKEN_PATHS.some((p) => p.test(fullPath)) && sameToken(query)) return next()
  res.status(401).json({ ok: false, error: 'Missing or invalid API token. Use SuperReel\'s own window.' })
}
