import { getDb } from '../db'

/** Managed by their own endpoints; never sent to, or writable by, the settings screen. */
function isProtected(key: string): boolean {
  return key.startsWith('meta.')
}

export async function getSettings(): Promise<Record<string, string>> {
  const db = getDb()
  const rows = await db.appSetting.findMany()
  const out: Record<string, string> = {}
  for (const r of rows) if (!isProtected(r.key)) out[r.key] = r.value
  // defaults
  if (!out['theme']) out['theme'] = 'dark'
  if (!out['timezone']) out['timezone'] = process.env.DEFAULT_TIMEZONE || 'Asia/Phnom_Penh'
  return out
}

export async function updateSetting(key: string, value: string): Promise<void> {
  if (isProtected(key)) throw Object.assign(new Error('This setting cannot be changed here.'), { status: 400 })
  const db = getDb()
  await db.appSetting.upsert({
    where: { key },
    update: { value },
    create: { key, value }
  })
}
