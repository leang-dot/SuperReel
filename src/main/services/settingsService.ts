import { getDb } from '../db'

export async function getSettings(): Promise<Record<string, string>> {
  const db = getDb()
  const rows = await db.appSetting.findMany()
  const out: Record<string, string> = {}
  for (const r of rows) out[r.key] = r.value
  // defaults
  if (!out['theme']) out['theme'] = 'dark'
  if (!out['timezone']) out['timezone'] = process.env.DEFAULT_TIMEZONE || 'Asia/Phnom_Penh'
  return out
}

export async function updateSetting(key: string, value: string): Promise<void> {
  const db = getDb()
  await db.appSetting.upsert({
    where: { key },
    update: { value },
    create: { key, value }
  })
}
