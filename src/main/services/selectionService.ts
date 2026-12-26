import { getDb } from '../db'

const KEY = 'selectedPageIds'

export async function getSelectedPageIds(): Promise<string[]> {
  const db = getDb()
  const setting = await db.appSetting.findUnique({ where: { key: KEY } })
  if (!setting) return []
  try {
    const parsed = JSON.parse(setting.value)
    if (!Array.isArray(parsed)) return []
    const valid = parsed.filter((id): id is string => typeof id === 'string')
    if (valid.length === 0) return []
    const rows = await db.facebookPage.findMany({
      where: { id: { in: valid } },
      select: { id: true }
    })
    return rows.map((r) => r.id)
  } catch {
    return []
  }
}

export async function setSelectedPageIds(ids: unknown): Promise<string[]> {
  if (!Array.isArray(ids)) throw new Error('pageIds must be an array')
  const clean = [...new Set(ids.filter((id): id is string => typeof id === 'string' && id.length > 0))]
  const db = getDb()
  const rows = clean.length
    ? await db.facebookPage.findMany({ where: { id: { in: clean } }, select: { id: true } })
    : []
  const valid = rows.map((r) => r.id)

  await db.appSetting.upsert({
    where: { key: KEY },
    update: { value: JSON.stringify(valid) },
    create: { key: KEY, value: JSON.stringify(valid) }
  })

  return valid
}
