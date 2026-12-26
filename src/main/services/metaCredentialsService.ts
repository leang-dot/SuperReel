import { getDb } from '../db'
import { decryptSecret, encryptSecret } from './cryptoService'
import { logAudit } from './auditService'
import { getMetaAppInfo, getMetaCredentialSource, isMetaConfigured, setSavedMetaCredentials, testMetaCredentials } from './metaService'

const APP_ID_KEY = 'meta.appId'
const APP_SECRET_KEY = 'meta.appSecret'

function err(message: string, status = 400): Error & { status: number } {
  return Object.assign(new Error(message), { status })
}

export async function loadSavedMetaCredentials(): Promise<void> {
  const rows = await getDb().appSetting.findMany({ where: { key: { in: [APP_ID_KEY, APP_SECRET_KEY] } } })
  const appId = rows.find((r) => r.key === APP_ID_KEY)?.value
  const encrypted = rows.find((r) => r.key === APP_SECRET_KEY)?.value
  const appSecret = decryptSecret(encrypted)
  setSavedMetaCredentials(appId && appSecret ? { appId, appSecret } : null)
}

/** Never returns the secret. */
export function getMetaCredentialStatus() {
  return { source: getMetaCredentialSource(), configured: isMetaConfigured(), ...getMetaAppInfo() }
}

/** Checks the credentials with Meta first, so a typo is caught here and not at login. */
export async function saveMetaCredentials(input: { appId?: unknown; appSecret?: unknown }) {
  if (getMetaCredentialSource() === 'environment') {
    throw err('Meta credentials are set by environment variables. Remove those first to manage them here.')
  }
  const appId = String(input.appId ?? '').trim()
  const appSecret = String(input.appSecret ?? '').trim()
  if (!appId || !appSecret) throw err('Enter both the App ID and the App secret.')
  try {
    await testMetaCredentials(appId, appSecret)
  } catch (e) {
    throw err(`Meta did not accept these credentials: ${e instanceof Error ? e.message : String(e)}`)
  }
  const encrypted = encryptSecret(appSecret)!
  const db = getDb()
  await db.$transaction([
    db.appSetting.upsert({ where: { key: APP_ID_KEY }, update: { value: appId }, create: { key: APP_ID_KEY, value: appId } }),
    db.appSetting.upsert({ where: { key: APP_SECRET_KEY }, update: { value: encrypted }, create: { key: APP_SECRET_KEY, value: encrypted } })
  ])
  setSavedMetaCredentials({ appId, appSecret })
  await logAudit({ action: 'settings.meta_credentials_saved', message: 'Saved Meta app credentials' })
  return getMetaCredentialStatus()
}

export async function clearMetaCredentials() {
  await getDb().appSetting.deleteMany({ where: { key: { in: [APP_ID_KEY, APP_SECRET_KEY] } } })
  setSavedMetaCredentials(null)
  await logAudit({ action: 'settings.meta_credentials_removed', message: 'Removed saved Meta app credentials' })
  return getMetaCredentialStatus()
}
