import { getDb } from '../db'
import { logAudit } from './auditService'
import { decryptSecret, encryptSecret } from './cryptoService'
import {
  fetchAuthorizedPages,
  MetaApiError,
  type SyncedPage
} from './metaService'

const accountFields = {
  id: true,
  accountName: true,
  metaUserId: true,
  tokenExpiresAt: true,
  scopes: true,
  connectionStatus: true,
  lastSyncedAt: true,
  lastErrorMessage: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { pages: true, browserSessions: true } }
} as const

const pageFields = {
  id: true,
  accountId: true,
  pageId: true,
  pageName: true,
  category: true,
  profilePictureUrl: true,
  connectionStatus: true,
  lastErrorMessage: true,
  tasksCount: true,
  createdAt: true,
  updatedAt: true,
  account: { select: { id: true, accountName: true, connectionStatus: true } }
} as const

function safeError(err: unknown): string {
  if (err instanceof Error) return err.message.slice(0, 1000)
  return String(err).slice(0, 1000)
}

export async function listAccounts() {
  const db = getDb()
  return db.facebookAccount.findMany({
    orderBy: { createdAt: 'desc' },
    select: accountFields
  })
}

export async function getAccountWithPages(id: string) {
  const db = getDb()
  return db.facebookAccount.findUnique({
    where: { id },
    select: {
      ...accountFields,
      pages: {
        orderBy: { pageName: 'asc' },
        select: pageFields
      }
    }
  })
}

export async function createAccountPlaceholder(accountName: string) {
  const db = getDb()
  const account = await db.facebookAccount.create({
    data: {
      accountName,
      connectionStatus: 'disconnected'
    },
    select: accountFields
  })
  await logAudit({
    accountId: account.id,
    action: 'account.create_placeholder',
    message: `Created account record "${accountName}" (not connected to Meta yet)`
  })
  return account
}

export async function deleteAccount(id: string) {
  const db = getDb()
  const existing = await db.facebookAccount.findUnique({ where: { id } })
  if (!existing) return

  // Log before deleting: AuditLog.accountId has a foreign key to FacebookAccount.
  await logAudit({
    accountId: id,
    action: 'account.delete',
    message: `Deleted account "${existing.accountName}" and related local records`
  })
  await db.facebookAccount.delete({ where: { id } })
}

export async function connectMetaAccount(params: {
  accountId: string
  accessToken: string
  metaUserId: string
  scopes: string[]
  expiresAt?: number
  accountName?: string
}): Promise<void> {
  const db = getDb()
  const rawExpiry = params.expiresAt
  const expiryMs = rawExpiry
    ? rawExpiry < 1_000_000_000_000
      ? rawExpiry * 1000
      : rawExpiry
    : null
  const expiresAt = expiryMs ? new Date(Math.min(expiryMs, 4102444800000)) : null

  if (params.metaUserId) {
    const existing = await db.facebookAccount.findUnique({ where: { metaUserId: params.metaUserId } })
    if (existing && existing.id !== params.accountId) {
      throw new Error('This Meta account is already connected to another local account in SuperReel.')
    }
  }

  try {
    await db.facebookAccount.update({
      where: { id: params.accountId },
      data: {
        encryptedAccessToken: encryptSecret(params.accessToken),
        metaUserId: params.metaUserId || null,
        scopes: JSON.stringify(params.scopes || []),
        tokenExpiresAt: expiresAt,
        connectionStatus: 'connected',
        lastErrorMessage: null,
        lastSyncedAt: new Date(),
        ...(params.accountName ? { accountName: params.accountName } : {})
      }
    })
  } catch (error: any) {
    if (error?.code === 'P2002' && String(error?.meta?.target || '').includes('metaUserId')) {
      throw new Error('This Meta account is already connected to another local account in SuperReel.')
    }
    throw error
  }

  await logAudit({
    accountId: params.accountId,
    action: 'account.meta_connected',
    message: 'Connected account with Meta OAuth',
    metadata: { metaUserId: params.metaUserId, scopes: params.scopes }
  })
}

/** Only an expired or revoked login changes the status; a network blip must not block publishing. */
export async function markAccountTokenProblem(accountId: string, err: unknown): Promise<void> {
  const db = getDb()
  const tokenProblem = err instanceof MetaApiError && err.isExpiredToken
  const message = safeError(err)

  await db.facebookAccount.update({
    where: { id: accountId },
    data: {
      ...(tokenProblem ? { connectionStatus: 'expired' } : {}),
      lastErrorMessage: message
    }
  }).catch(() => undefined)

  await logAudit({
    accountId,
    level: 'warn',
    action: 'account.token_problem',
    message,
    metadata: { tokenProblem }
  })
}

export async function disconnectAccount(id: string): Promise<void> {
  const db = getDb()
  const existing = await db.facebookAccount.findUnique({ where: { id } })
  if (!existing) return

  await logAudit({
    accountId: id,
    action: 'account.disconnect',
    message: `Disconnected account "${existing.accountName}" and cleared local tokens`
  })

  await db.$transaction([
    db.facebookPage.updateMany({
      where: { accountId: id },
      data: {
        encryptedPageToken: null,
        connectionStatus: 'disconnected',
        lastErrorMessage: null
      }
    }),
    db.facebookAccount.update({
      where: { id },
      data: {
        encryptedAccessToken: null,
        metaUserId: null,
        scopes: null,
        tokenExpiresAt: null,
        connectionStatus: 'disconnected',
        lastSyncedAt: null,
        lastErrorMessage: null
      }
    })
  ])
}

export async function syncAccountPages(accountId: string): Promise<{ count: number }> {
  const db = getDb()
  const account = await db.facebookAccount.findUnique({ where: { id: accountId } })
  if (!account) throw new Error('Account not found.')
  if (!account.encryptedAccessToken) throw new Error('Account is not connected to Meta.')

  let token: string
  try {
    const decrypted = decryptSecret(account.encryptedAccessToken)
    if (!decrypted) throw new Error('Stored access token is empty.')
    token = decrypted
  } catch (err) {
    // The stored login itself is unreadable, so the account cannot be used.
    await db.facebookAccount.update({
      where: { id: accountId },
      data: { connectionStatus: 'error', lastErrorMessage: safeError(err) }
    })
    throw err
  }

  try {
    const pages: SyncedPage[] = await fetchAuthorizedPages(token)

    await db.$transaction([
      ...pages.map((page) =>
        db.facebookPage.upsert({
          where: {
            accountId_pageId: { accountId, pageId: page.pageId }
          },
          update: {
            pageName: page.pageName,
            category: page.category,
            profilePictureUrl: page.profilePictureUrl,
            encryptedPageToken: page.pageToken
              ? encryptSecret(page.pageToken)
              : undefined,
            connectionStatus: 'connected',
            lastErrorMessage: null
          },
          create: {
            accountId,
            pageId: page.pageId,
            pageName: page.pageName,
            category: page.category,
            profilePictureUrl: page.profilePictureUrl,
            encryptedPageToken: encryptSecret(page.pageToken),
            connectionStatus: 'connected'
          }
        })
      ),
      db.facebookAccount.update({
        where: { id: accountId },
        data: {
          connectionStatus: 'connected',
          lastSyncedAt: new Date(),
          lastErrorMessage: null
        }
      })
    ])

    await logAudit({
      accountId,
      action: 'account.pages_synced',
      message: `Synchronized ${pages.length} authorized Page(s)`,
      metadata: { count: pages.length }
    })

    return { count: pages.length }
  } catch (err) {
    await markAccountTokenProblem(accountId, err)
    throw err
  }
}
