import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { app } from 'electron'
import { getRuntimePaths } from '../runtimePaths'

const KEY_FILE = 'encryption.key'
let cachedKey: Buffer | null = null

function decodeKey(value: string): Buffer {
  const cleaned = value.trim()
  if (/^[a-fA-F0-9]{64}$/.test(cleaned)) return Buffer.from(cleaned, 'hex')

  const base64 = cleaned.replace(/^base64:/i, '')
  const decoded = Buffer.from(base64, 'base64')
  if (decoded.length === 32) return decoded

  throw new Error(
    'APP_ENCRYPTION_KEY must be a 32-byte base64 value or a 64-character hex value.'
  )
}

function packagedKey(): Buffer {
  // Store encryption key next to other app-managed data (userData). Never in project folder.
  const keyPath = path.join(getRuntimePaths().userDataDir, KEY_FILE)
  if (fs.existsSync(keyPath)) {
    const existing = fs.readFileSync(keyPath, 'utf8').trim()
    if (existing) return decodeKey(existing)
  }

  const generated = crypto.randomBytes(32).toString('base64')
  fs.mkdirSync(path.dirname(keyPath), { recursive: true })
  fs.writeFileSync(keyPath, generated, { encoding: 'utf8', mode: 0o600 })
  return Buffer.from(generated, 'base64')
}

export function getEncryptionKey(): Buffer {
  if (cachedKey) return cachedKey

  const configured = process.env.APP_ENCRYPTION_KEY
  if (configured && configured.trim()) {
    cachedKey = decodeKey(configured)
    return cachedKey
  }

  if (app.isPackaged) {
    cachedKey = packagedKey()
    return cachedKey
  }

  throw new Error(
    'APP_ENCRYPTION_KEY is not configured. Add a 32-byte base64 key to .env before connecting accounts.'
  )
}

export function encryptSecret(secret: string | null | undefined): string | null {
  if (!secret) return null
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv)
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return [
    'v1',
    iv.toString('base64'),
    tag.toString('base64'),
    encrypted.toString('base64')
  ].join('.')
}

export function decryptSecret(payload: string | null | undefined): string | null {
  if (!payload) return null
  const parts = payload.split('.')
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Stored token has an unsupported encryption format.')
  }

  const iv = Buffer.from(parts[1], 'base64')
  const tag = Buffer.from(parts[2], 'base64')
  const encrypted = Buffer.from(parts[3], 'base64')
  const decipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKey(), iv)
  decipher.setAuthTag(tag)
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()])
  return decrypted.toString('utf8')
}

export function isEncryptedSecret(payload: string | null | undefined): boolean {
  return typeof payload === 'string' && payload.startsWith('v1.') && payload.split('.').length === 4
}
