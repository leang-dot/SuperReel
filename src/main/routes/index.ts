import crypto from 'crypto'
import fs from 'fs'
import type { Express, Request, Response, NextFunction } from 'express'
import { getDb, getDatabasePath } from '../db'
import { getRuntimePaths } from '../runtimePaths'
import { getBackendPort } from '../server'
import { getDashboardStats } from '../services/statsService'
import {
  listAccounts,
  createAccountPlaceholder,
  deleteAccount,
  getAccountWithPages,
  connectMetaAccount,
  disconnectAccount,
  syncAccountPages
} from '../services/accountService'
import { listPages } from '../services/pageService'
import {
  listFolders,
  listMediaFiles,
  scanMediaFolder,
  createFolder,
  renameFolder,
  deleteFolder,
  importFilesFromPaths,
  importUploadedFiles,
  getMediaFileContent,
  updateMediaFile,
  deleteMediaFile,
  batchMediaFiles
} from '../services/mediaService'
import { listHistory } from '../services/historyService'
import { listTasks } from '../services/taskService'
import {
  approveAutomationExecution,
  createAutomationTask,
  deleteAutomationTask,
  getAutomationExecution,
  getAutomationTask,
  listAutomationExecutions,
  listAutomationTasks,
  pauseAutomationTask,
  rejectAutomationExecution,
  resumeAutomationTask,
  startAutomationTask,
  stopAutomationTask,
  updateAutomationTask
} from '../services/automationService'
import {
  getAutomationState,
  runAutomationTick
} from '../services/automationEngineService'
import { buildAnalyticsExport, getAnalyticsOverview, resolveAnalyticsRange, syncPageInsights } from '../services/analyticsService'
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  unreadNotificationCount
} from '../services/notificationService'
import {
  cancelPublishJob,
  createPublishJob,
  getPublishJob,
  getPublishingCapabilities,
  listPublishingHistory,
  listPublishJobs,
  markManualStoryComplete,
  publishJobNow,
  resolveUnverifiedItem,
  retryPublishJob
} from '../services/publishService'
import {
  cancelScheduledJob,
  createScheduledJob,
  getSchedulerState,
  listScheduledJobs,
  recoverScheduledJobsOnStartup,
  runSchedulerTick,
  updateScheduledJob
} from '../services/schedulerService'
import { clearMetaCredentials, getMetaCredentialStatus, saveMetaCredentials } from '../services/metaCredentialsService'
import { getSettings, updateSetting } from '../services/settingsService'
import { getSelectedPageIds, setSelectedPageIds } from '../services/selectionService'
import { logAudit } from '../services/auditService'
import {
  listSessions as listBrowserSessions,
  createSession as createBrowserSession,
  openTab as openBrowserTab,
  closeTab as closeBrowserTab,
  closeSession as closeBrowserSession,
  refreshTab as refreshBrowserTab,
  switchTab as switchBrowserTab,
  renameTab as renameBrowserTab,
  scrollTab as scrollBrowserTab,
  getBrowserState,
  stopAllBrowserActivity
} from '../services/browserService'
import {
  createPostJob,
  deletePostJob,
  downloadVideoFromUrl,
  getLdPlayerSetup,
  launchEmulator,
  linkAccountToEmulator,
  listEmulators,
  listPostJobs,
  quitEmulator,
  setLdConsolePath,
  syncEmulators,
  updatePostJob
} from '../services/ldplayerService'
import { takeScreenshot } from '../services/ldAdbService'
import { getRunnerState, startRunner, stopRunner, runTick, runSingleJob } from '../services/ldJobRunner'
import {
  buildAuthorizationUrl,
  computePermissionStatus,
  debugToken,
  exchangeCodeForToken,
  exchangeForLongLivedToken,
  fetchIdentity,
  isMetaConfigured,
  REQUIRED_SCOPES
} from '../services/metaService'

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<unknown>
function asyncHandler(fn: AsyncHandler) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next)
  }
}

function param(req: Request, key: string): string {
  const value = req.params[key]
  return Array.isArray(value) ? value[0] : value
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function callbackPage(title: string, message: string, success: boolean): string {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>${escapeHtml(title)} - SuperReel</title>
<style>
body{font-family:Segoe UI,system-ui,sans-serif;background:#0b1220;color:#e5e7eb;margin:0;display:grid;place-items:center;min-height:100vh}
.card{max-width:560px;padding:32px;border:1px solid #1e293b;border-radius:16px;background:#111827;text-align:center}
.ok{color:#34d399}.bad{color:#f87171}
</style></head>
<body><div class="card">
<div class="${success ? 'ok' : 'bad'}" style="font-size:32px">${success ? '✓' : '!'}</div>
<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>
<p style="color:#94a3b8;font-size:13px">You can close this window and return to SuperReel.</p>
</div></body></html>`
}

type LoginAttempt = { status: 'pending' | 'success' | 'failed'; message: string; expiresAt: number }
const LOGIN_TTL_MS = 10 * 60 * 1000
const loginAttempts = new Map<string, LoginAttempt>()

function finishLogin(state: string, status: 'success' | 'failed', message: string): void {
  const attempt = loginAttempts.get(state)
  if (attempt?.status === 'pending') loginAttempts.set(state, { ...attempt, status, message })
}

export function registerRoutes(app: Express): void {
  app.get('/api/health', asyncHandler(async (_req, res) => {
    const db = getDb()
    await db.$queryRaw`SELECT 1`
    res.json({ ok: true, data: { status: 'ok', service: 'superreel-backend', time: new Date().toISOString(), port: getBackendPort() } })
  }))

  app.get('/api/runtime', asyncHandler(async (_req, res) => {
    const paths = getRuntimePaths()
    let version = ''
    try { version = require('../../package.json').version || '' } catch { version = process.env.npm_package_version || '' }
    res.json({ ok: true, data: {
      mode: paths.mode,
      port: getBackendPort(),
      databasePath: getDatabasePath(),
      dataDir: paths.dataDir,
      mediaRoot: paths.mediaRoot,
      browserProfilesRoot: paths.browserProfilesRoot,
      logsDir: paths.logsDir,
      userDataDir: paths.userDataDir,
      platform: process.platform,
      version
    } })
  }))

  app.get('/api/dashboard/stats', asyncHandler(async (_req, res) => {
    res.json({ ok: true, data: await getDashboardStats() })
  }))

  // Analytics / Reporting (Phase 8)
  const analyticsFilters = (req: Request) => ({
    range: typeof req.query.range === 'string' ? req.query.range as any : undefined,
    from: typeof req.query.from === 'string' ? req.query.from : undefined,
    to: typeof req.query.to === 'string' ? req.query.to : undefined,
    accountId: typeof req.query.accountId === 'string' ? req.query.accountId : undefined,
    pageId: typeof req.query.pageId === 'string' ? req.query.pageId : undefined,
    contentType: typeof req.query.contentType === 'string' ? req.query.contentType : undefined,
    taskId: typeof req.query.taskId === 'string' ? req.query.taskId : undefined,
    q: typeof req.query.q === 'string' ? req.query.q : undefined,
    sort: typeof req.query.sort === 'string' ? req.query.sort : undefined,
    tz: typeof req.query.tz === 'string' ? req.query.tz : undefined
  })
  app.get('/api/analytics/overview', asyncHandler(async (req, res) => {
    res.json({ ok: true, data: await getAnalyticsOverview(analyticsFilters(req)) })
  }))
  app.post('/api/analytics/sync', asyncHandler(async (req, res) => {
    const body = (req.body && typeof req.body === 'object') ? req.body : {}
    res.json({ ok: true, data: await syncPageInsights({ ...analyticsFilters(req), ...body }) })
  }))
  app.get('/api/analytics/export', asyncHandler(async (req, res) => {
    const format = String(req.query.format || 'csv').toLowerCase() === 'json' ? 'json' : 'csv'
    const file = await buildAnalyticsExport(analyticsFilters(req), format as any)
    res.setHeader('Content-Type', file.mimeType)
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`)
    res.send(file.body)
  }))

  // Accounts
  app.get('/api/accounts', asyncHandler(async (_req, res) => {
    res.json({ ok: true, data: await listAccounts() })
  }))
  app.get('/api/accounts/:id', asyncHandler(async (req, res) => {
    const account = await getAccountWithPages(param(req, 'id'))
    if (!account) return res.status(404).json({ ok: false, error: 'Account not found' })
    res.json({ ok: true, data: account })
  }))
  app.post('/api/accounts', asyncHandler(async (req, res) => {
    const { accountName } = req.body || {}
    if (!accountName || typeof accountName !== 'string') {
      return res.status(400).json({ ok: false, error: 'accountName is required' })
    }
    res.json({ ok: true, data: await createAccountPlaceholder(accountName.trim()) })
  }))
  app.delete('/api/accounts/:id', asyncHandler(async (req, res) => {
    await deleteAccount(param(req, 'id'))
    res.json({ ok: true })
  }))
  app.post('/api/accounts/:id/disconnect', asyncHandler(async (req, res) => {
    await disconnectAccount(param(req, 'id'))
    res.json({ ok: true })
  }))
  app.post('/api/accounts/:id/sync', asyncHandler(async (req, res) => {
    const result = await syncAccountPages(param(req, 'id'))
    res.json({ ok: true, data: result })
  }))
  app.get('/api/accounts/:id/permissions', asyncHandler(async (req, res) => {
    const db = getDb()
    const account = await db.facebookAccount.findUnique({
      where: { id: param(req, 'id') },
      select: {
        scopes: true,
        tokenExpiresAt: true,
        connectionStatus: true,
        lastErrorMessage: true
      }
    })
    if (!account) return res.status(404).json({ ok: false, error: 'Account not found' })

    let grantedScopes: string[] = []
    try {
      const parsed = JSON.parse(account.scopes || '[]')
      if (Array.isArray(parsed)) grantedScopes = parsed.filter((s): s is string => typeof s === 'string')
    } catch {
      grantedScopes = []
    }

    res.json({
      ok: true,
      data: {
        ...computePermissionStatus(grantedScopes),
        requiredScopes: REQUIRED_SCOPES,
        tokenExpiresAt: account.tokenExpiresAt,
        connectionStatus: account.connectionStatus,
        lastErrorMessage: account.lastErrorMessage
      }
    })
  }))

  // Pages
  app.get('/api/pages', asyncHandler(async (req, res) => {
    const accountId = typeof req.query.accountId === 'string' ? req.query.accountId : undefined
    res.json({ ok: true, data: await listPages(accountId) })
  }))

  // Page selection (shared by publishing modules)
  app.get('/api/selection/pages', asyncHandler(async (_req, res) => {
    res.json({ ok: true, data: await getSelectedPageIds() })
  }))
  app.post('/api/selection/pages', asyncHandler(async (req, res) => {
    const selected = await setSelectedPageIds(req.body?.pageIds)
    await logAudit({ action: 'page.selection_updated', message: `Selected ${selected.length} Page(s)`, metadata: { count: selected.length } })
    res.json({ ok: true, data: selected })
  }))

  // Media
  app.get('/api/media/folders', asyncHandler(async (_req, res) => {
    res.json({ ok: true, data: await listFolders() })
  }))
  app.get('/api/media/files', asyncHandler(async (req, res) => {
    const folderId = typeof req.query.folderId === 'string' ? req.query.folderId : undefined
    const type = typeof req.query.type === 'string' ? req.query.type : undefined
    const q = typeof req.query.q === 'string' ? req.query.q : undefined
    res.json({ ok: true, data: await listMediaFiles({ folderId, type, q }) })
  }))
  app.post('/api/media/scan', asyncHandler(async (req, res) => {
    const { folderPath } = req.body || {}
    if (!folderPath || typeof folderPath !== 'string') {
      return res.status(400).json({ ok: false, error: 'folderPath is required' })
    }
    res.json({ ok: true, data: await scanMediaFolder(folderPath) })
  }))
  app.post('/api/media/folders', asyncHandler(async (req, res) => {
    const folderName = String(req.body?.folderName || '').trim()
    if (!folderName) return res.status(400).json({ ok: false, error: 'folderName is required' })
    const parentId = typeof req.body?.parentId === 'string' ? req.body.parentId : null
    res.json({ ok: true, data: await createFolder({ folderName, parentId }) })
  }))
  app.patch('/api/media/folders/:id', asyncHandler(async (req, res) => {
    const folderName = String(req.body?.folderName || '').trim()
    if (!folderName) return res.status(400).json({ ok: false, error: 'folderName is required' })
    res.json({ ok: true, data: await renameFolder(param(req, 'id'), folderName) })
  }))
  app.delete('/api/media/folders/:id', asyncHandler(async (req, res) => {
    const deleteFromDisk = req.query.deleteFromDisk === 'true'
    res.json({ ok: true, data: await deleteFolder(param(req, 'id'), deleteFromDisk) })
  }))
  app.post('/api/media/import', asyncHandler(async (req, res) => {
    const { filePaths } = req.body || {}
    if (!Array.isArray(filePaths) || filePaths.some((p) => typeof p !== 'string')) {
      return res.status(400).json({ ok: false, error: 'filePaths must be an array of strings' })
    }
    const folderId = typeof req.body?.folderId === 'string' ? req.body.folderId : null
    res.json({ ok: true, data: await importFilesFromPaths(filePaths, folderId) })
  }))
  app.post('/api/media/upload', asyncHandler(async (req, res) => {
    const files = req.body?.files
    if (!Array.isArray(files)) return res.status(400).json({ ok: false, error: 'files must be an array' })
    const folderId = typeof req.body?.folderId === 'string' ? req.body.folderId : null
    res.json({ ok: true, data: await importUploadedFiles(files, folderId) })
  }))
  app.get('/api/media/files/:id/content', asyncHandler(async (req, res, next) => {
    const content = await getMediaFileContent(param(req, 'id'))
    if (!content || !fs.existsSync(content.filePath)) {
      return res.status(404).json({ ok: false, error: 'Media file not found' })
    }
    res.setHeader('Content-Type', content.mimeType)
    res.setHeader('Content-Length', String(content.size))
    fs.createReadStream(content.filePath).on('error', next).pipe(res)
  }))
  app.get('/api/media/files/:id', asyncHandler(async (req, res) => {
    const db = getDb()
    const file = await db.mediaFile.findUnique({
      where: { id: param(req, 'id') },
      include: { folder: { select: { id: true, folderName: true, path: true } } }
    })
    if (!file) return res.status(404).json({ ok: false, error: 'Media file not found' })
    res.json({ ok: true, data: file })
  }))
  app.patch('/api/media/files/:id', asyncHandler(async (req, res) => {
    const patch = {
      filename: typeof req.body?.filename === 'string' ? req.body.filename : undefined,
      description: typeof req.body?.description === 'string' ? req.body.description : undefined,
      tags: req.body?.tags,
      publishingStatus: typeof req.body?.publishingStatus === 'string' ? req.body.publishingStatus : undefined
    }
    res.json({ ok: true, data: await updateMediaFile(param(req, 'id'), patch) })
  }))
  app.delete('/api/media/files/:id', asyncHandler(async (req, res) => {
    const deleteFromDisk = req.query.deleteFromDisk === 'true'
    await deleteMediaFile(param(req, 'id'), deleteFromDisk)
    res.json({ ok: true })
  }))
  app.post('/api/media/batch', asyncHandler(async (req, res) => {
    const action = String(req.body?.action || '') as 'delete' | 'move' | 'status' | 'tags'
    if (!['delete', 'move', 'status', 'tags'].includes(action)) {
      return res.status(400).json({ ok: false, error: 'Invalid batch action' })
    }
    const result = await batchMediaFiles({
      ids: req.body?.ids,
      action,
      folderId: typeof req.body?.folderId === 'string' ? req.body.folderId : undefined,
      publishingStatus: typeof req.body?.publishingStatus === 'string' ? req.body.publishingStatus : undefined,
      tags: req.body?.tags,
      deleteFromDisk: req.body?.deleteFromDisk === true
    })
    res.json({ ok: true, data: result })
  }))

  // Browser sessions and tabs
  app.get('/api/browser/sessions', asyncHandler(async (_req, res) => {
    res.json({ ok: true, data: await listBrowserSessions() })
  }))
  app.get('/api/browser/state', asyncHandler(async (_req, res) => {
    res.json({ ok: true, data: getBrowserState() })
  }))
  app.post('/api/browser/sessions', asyncHandler(async (req, res) => {
    const session = await createBrowserSession({
      sessionName: String(req.body?.sessionName || ''),
      accountId: typeof req.body?.accountId === 'string' ? req.body.accountId : null
    })
    res.json({ ok: true, data: session })
  }))
  app.delete('/api/browser/sessions/:id', asyncHandler(async (req, res) => {
    await closeBrowserSession(param(req, 'id'))
    res.json({ ok: true })
  }))
  app.post('/api/browser/sessions/:id/tabs', asyncHandler(async (req, res) => {
    const tab = await openBrowserTab({
      sessionId: param(req, 'id'),
      tabName: String(req.body?.tabName || ''),
      url: String(req.body?.url || ''),
      pageRef: typeof req.body?.pageRef === 'string' ? req.body.pageRef : null
    })
    res.json({ ok: true, data: tab })
  }))
  app.patch('/api/browser/tabs/:id', asyncHandler(async (req, res) => {
    await renameBrowserTab(param(req, 'id'), String(req.body?.tabName || ''))
    res.json({ ok: true })
  }))
  app.delete('/api/browser/tabs/:id', asyncHandler(async (req, res) => {
    await closeBrowserTab(param(req, 'id'))
    res.json({ ok: true })
  }))
  app.post('/api/browser/tabs/:id/refresh', asyncHandler(async (req, res) => {
    await refreshBrowserTab(param(req, 'id'))
    res.json({ ok: true })
  }))
  app.post('/api/browser/tabs/:id/switch', asyncHandler(async (req, res) => {
    await switchBrowserTab(param(req, 'id'))
    res.json({ ok: true })
  }))
  app.post('/api/browser/tabs/:id/scroll', asyncHandler(async (req, res) => {
    const action = String(req.body?.action || 'once') as 'once' | 'start' | 'pause' | 'resume' | 'stop'
    const direction = String(req.body?.direction || 'down') as 'up' | 'down'
    const amount = Number(req.body?.amount || 600)
    const state = await scrollBrowserTab(param(req, 'id'), action, direction, amount)
    res.json({ ok: true, data: state })
  }))
  app.post('/api/browser/stop-all', asyncHandler(async (_req, res) => {
    res.json({ ok: true, data: await stopAllBrowserActivity() })
  }))

  // Publishing (Phase 5)
  app.get('/api/publishing/capabilities', asyncHandler(async (_req, res) => {
    res.json({ ok: true, data: await getPublishingCapabilities() })
  }))
  app.get('/api/publishing/jobs', asyncHandler(async (req, res) => {
    res.json({ ok: true, data: await listPublishJobs({
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      contentType: typeof req.query.contentType === 'string' ? req.query.contentType : undefined,
      accountId: typeof req.query.accountId === 'string' ? req.query.accountId : undefined,
      pageId: typeof req.query.pageId === 'string' ? req.query.pageId : undefined,
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
      from: typeof req.query.from === 'string' ? req.query.from : undefined,
      to: typeof req.query.to === 'string' ? req.query.to : undefined
    }) })
  }))
  app.get('/api/publishing/jobs/:id', asyncHandler(async (req, res) => {
    res.json({ ok: true, data: await getPublishJob(param(req, 'id')) })
  }))
  app.post('/api/publishing/jobs', asyncHandler(async (req, res) => {
    const job = await createPublishJob({
      accountId: String(req.body?.accountId || ''),
      pageIds: Array.isArray(req.body?.pageIds) ? req.body.pageIds : [],
      contentType: req.body?.contentType,
      mediaIds: Array.isArray(req.body?.mediaIds) ? req.body.mediaIds : [],
      caption: typeof req.body?.caption === 'string' ? req.body.caption : '',
      hashtags: typeof req.body?.hashtags === 'string' ? req.body.hashtags : '',
      scheduledAt: typeof req.body?.scheduledAt === 'string' ? req.body.scheduledAt : null,
      mode: req.body?.mode === 'draft' ? 'draft' : 'ready',
      confirm: req.body?.confirm === true
    })
    res.json({ ok: true, data: job })
  }))
  app.post('/api/publishing/jobs/:id/publish', asyncHandler(async (req, res) => {
    if (req.body?.confirm !== true) {
      return res.status(400).json({ ok: false, error: 'Confirmation is required before publishing. Review the preview and confirm.' })
    }
    res.json({ ok: true, data: await publishJobNow(param(req, 'id')) })
  }))
  app.post('/api/publishing/jobs/:id/retry', asyncHandler(async (req, res) => {
    if (req.body?.confirm !== true) {
      return res.status(400).json({ ok: false, error: 'Confirmation is required before retrying publishing.' })
    }
    res.json({ ok: true, data: await retryPublishJob(param(req, 'id')) })
  }))
  app.post('/api/publishing/jobs/:id/items/:itemId/resolve', asyncHandler(async (req, res) => {
    if (typeof req.body?.published !== 'boolean') {
      return res.status(400).json({ ok: false, error: 'Say whether the post is on the Page.' })
    }
    res.json({ ok: true, data: await resolveUnverifiedItem(param(req, 'id'), param(req, 'itemId'), req.body.published) })
  }))
  app.post('/api/publishing/jobs/:id/cancel', asyncHandler(async (req, res) => {
    res.json({ ok: true, data: await cancelPublishJob(param(req, 'id')) })
  }))
  app.post('/api/publishing/jobs/:id/mark-manual-complete', asyncHandler(async (req, res) => {
    res.json({ ok: true, data: await markManualStoryComplete(param(req, 'id'), typeof req.body?.note === 'string' ? req.body.note : undefined) })
  }))

  // Schedule / history / tasks
  app.get('/api/schedule', asyncHandler(async (req, res) => {
    // Always expose scheduler-backed PublishJob records so the UI list IDs match
    // the edit/cancel endpoints. Legacy ScheduledPost rows remain in SQLite for
    // history/compatibility but are no longer served as editable scheduled jobs.
    res.json({ ok: true, data: await listScheduledJobs({
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      contentType: typeof req.query.contentType === 'string' ? req.query.contentType : undefined,
      accountId: typeof req.query.accountId === 'string' ? req.query.accountId : undefined,
      pageId: typeof req.query.pageId === 'string' ? req.query.pageId : undefined,
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
      from: typeof req.query.from === 'string' ? req.query.from : undefined,
      to: typeof req.query.to === 'string' ? req.query.to : undefined
    }) })
  }))
  app.post('/api/schedule', asyncHandler(async (req, res) => {
    res.json({ ok: true, data: await createScheduledJob(req.body || {}) })
  }))
  app.patch('/api/schedule/:id', asyncHandler(async (req, res) => {
    res.json({ ok: true, data: await updateScheduledJob(param(req, 'id'), req.body || {}) })
  }))
  app.post('/api/schedule/:id/cancel', asyncHandler(async (req, res) => {
    res.json({ ok: true, data: await cancelScheduledJob(param(req, 'id')) })
  }))
  app.post('/api/schedule/run-due', asyncHandler(async (_req, res) => {
    res.json({ ok: true, data: await runSchedulerTick({ checkReels: true }) })
  }))
  app.get('/api/schedule/state', asyncHandler(async (_req, res) => {
    res.json({ ok: true, data: getSchedulerState() })
  }))
  app.post('/api/schedule/recover', asyncHandler(async (_req, res) => {
    res.json({ ok: true, data: await recoverScheduledJobsOnStartup() })
  }))
  app.get('/api/history', asyncHandler(async (req, res) => {
    const hasFilters = ['status','contentType','accountId','pageId','q','from','to'].some((k) => typeof req.query[k] === 'string')
    if (hasFilters) {
      return res.json({ ok: true, data: await listPublishingHistory({
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        contentType: typeof req.query.contentType === 'string' ? req.query.contentType : undefined,
        accountId: typeof req.query.accountId === 'string' ? req.query.accountId : undefined,
        pageId: typeof req.query.pageId === 'string' ? req.query.pageId : undefined,
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        from: typeof req.query.from === 'string' ? req.query.from : undefined,
        to: typeof req.query.to === 'string' ? req.query.to : undefined
      }) })
    }
    res.json({ ok: true, data: await listHistory() })
  }))
  // Legacy tasks endpoint remains compatible with Phase 1 QA.
  app.get('/api/tasks', asyncHandler(async (_req, res) => res.json({ ok: true, data: await listTasks() })))

  // Automation / Task Management (Phase 7)
  const taskFilters = (req: Request) => ({
    status: typeof req.query.status === 'string' ? req.query.status : undefined,
    contentType: typeof req.query.contentType === 'string' ? req.query.contentType : undefined,
    accountId: typeof req.query.accountId === 'string' ? req.query.accountId : undefined,
    pageId: typeof req.query.pageId === 'string' ? req.query.pageId : undefined,
    q: typeof req.query.q === 'string' ? req.query.q : undefined
  })
  const executionFilters = (req: Request) => ({
    ...taskFilters(req),
    taskId: typeof req.query.taskId === 'string' ? req.query.taskId : undefined,
    from: typeof req.query.from === 'string' ? req.query.from : undefined,
    to: typeof req.query.to === 'string' ? req.query.to : undefined
  })
  app.get('/api/automation/state', asyncHandler(async (_req, res) => res.json({ ok: true, data: getAutomationState() })))
  app.post('/api/automation/run-due', asyncHandler(async (_req, res) => res.json({ ok: true, data: await runAutomationTick() })))
  app.get('/api/automation/tasks', asyncHandler(async (req, res) => res.json({ ok: true, data: await listAutomationTasks(taskFilters(req)) })))
  app.get('/api/automation/tasks/:id', asyncHandler(async (req, res) => res.json({ ok: true, data: await getAutomationTask(param(req, 'id')) })))
  app.post('/api/automation/tasks', asyncHandler(async (req, res) => res.json({ ok: true, data: await createAutomationTask(req.body || {}) })))
  app.patch('/api/automation/tasks/:id', asyncHandler(async (req, res) => res.json({ ok: true, data: await updateAutomationTask(param(req, 'id'), req.body || {}) })))
  app.delete('/api/automation/tasks/:id', asyncHandler(async (req, res) => res.json({ ok: true, data: await deleteAutomationTask(param(req, 'id')) })))
  app.post('/api/automation/tasks/:id/start', asyncHandler(async (req, res) => res.json({ ok: true, data: await startAutomationTask(param(req, 'id')) })))
  app.post('/api/automation/tasks/:id/pause', asyncHandler(async (req, res) => res.json({ ok: true, data: await pauseAutomationTask(param(req, 'id')) })))
  app.post('/api/automation/tasks/:id/resume', asyncHandler(async (req, res) => res.json({ ok: true, data: await resumeAutomationTask(param(req, 'id')) })))
  app.post('/api/automation/tasks/:id/stop', asyncHandler(async (req, res) => res.json({ ok: true, data: await stopAutomationTask(param(req, 'id')) })))
  app.post('/api/automation/tasks/:id/approve', asyncHandler(async (req, res) => res.json({ ok: true, data: await approveAutomationExecution(param(req, 'id'), String(req.body?.executionId || ''), typeof req.body?.note === 'string' ? req.body.note : undefined) })))
  app.post('/api/automation/tasks/:id/reject', asyncHandler(async (req, res) => res.json({ ok: true, data: await rejectAutomationExecution(param(req, 'id'), String(req.body?.executionId || ''), String(req.body?.reason || '')) })))
  app.get('/api/automation/executions', asyncHandler(async (req, res) => res.json({ ok: true, data: await listAutomationExecutions(executionFilters(req)) })))
  app.get('/api/automation/executions/:id', asyncHandler(async (req, res) => res.json({ ok: true, data: await getAutomationExecution(param(req, 'id')) })))
  app.get('/api/automation/notifications', asyncHandler(async (req, res) => res.json({ ok: true, data: {
    items: await listNotifications({
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      taskId: typeof req.query.taskId === 'string' ? req.query.taskId : undefined
    }),
    unread: await unreadNotificationCount()
  } })))
  app.post('/api/automation/notifications/read-all', asyncHandler(async (_req, res) => res.json({ ok: true, data: { affected: await markAllNotificationsRead() } })))
  app.post('/api/automation/notifications/:id/read', asyncHandler(async (req, res) => res.json({ ok: true, data: await markNotificationRead(param(req, 'id')) })))

  // LDPlayer
  app.get('/api/ldplayer/setup', asyncHandler(async (_req, res) => {
    res.json({ ok: true, data: await getLdPlayerSetup() })
  }))
  app.post('/api/ldplayer/setup', asyncHandler(async (req, res) => {
    const consolePath = String(req.body?.consolePath || '').trim()
    if (!consolePath) return res.status(400).json({ ok: false, error: 'consolePath is required' })
    const result = await setLdConsolePath(consolePath)
    if (!result.ok) return res.status(400).json({ ok: false, error: result.error })
    res.json({ ok: true })
  }))
  app.get('/api/ldplayer/emulators', asyncHandler(async (_req, res) => {
    res.json({ ok: true, data: await listEmulators() })
  }))
  app.post('/api/ldplayer/emulators/sync', asyncHandler(async (_req, res) => {
    res.json({ ok: true, data: await syncEmulators() })
  }))
  app.post('/api/ldplayer/emulators/:index/launch', asyncHandler(async (req, res) => {
    const index = parseInt(param(req, 'index'), 10)
    if (isNaN(index)) return res.status(400).json({ ok: false, error: 'Invalid index' })
    const result = await launchEmulator(index)
    if (!result.ok) return res.status(500).json({ ok: false, error: result.error })
    res.json({ ok: true })
  }))
  app.post('/api/ldplayer/emulators/:index/quit', asyncHandler(async (req, res) => {
    const index = parseInt(param(req, 'index'), 10)
    if (isNaN(index)) return res.status(400).json({ ok: false, error: 'Invalid index' })
    const result = await quitEmulator(index)
    if (!result.ok) return res.status(500).json({ ok: false, error: result.error })
    res.json({ ok: true })
  }))
  app.post('/api/ldplayer/emulators/:id/link', asyncHandler(async (req, res) => {
    const accountId = typeof req.body?.accountId === 'string' ? req.body.accountId : null
    res.json({ ok: true, data: await linkAccountToEmulator(param(req, 'id'), accountId) })
  }))
  app.get('/api/ldplayer/jobs', asyncHandler(async (req, res) => {
    res.json({ ok: true, data: await listPostJobs({
      emulatorId: typeof req.query.emulatorId === 'string' ? req.query.emulatorId : undefined,
      pageId: typeof req.query.pageId === 'string' ? req.query.pageId : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined
    }) })
  }))
  app.post('/api/ldplayer/jobs', asyncHandler(async (req, res) => {
    res.json({ ok: true, data: await createPostJob({
      emulatorId: String(req.body?.emulatorId || ''),
      pageId: String(req.body?.pageId || ''),
      mediaId: typeof req.body?.mediaId === 'string' ? req.body.mediaId : null,
      mediaUrl: typeof req.body?.mediaUrl === 'string' ? req.body.mediaUrl : null,
      caption: typeof req.body?.caption === 'string' ? req.body.caption : '',
      hashtags: typeof req.body?.hashtags === 'string' ? req.body.hashtags : '',
      scheduledAt: typeof req.body?.scheduledAt === 'string' ? req.body.scheduledAt : null,
      postMethod: typeof req.body?.postMethod === 'string' ? req.body.postMethod : 'screen_tap'
    }) })
  }))
  app.patch('/api/ldplayer/jobs/:id', asyncHandler(async (req, res) => {
    res.json({ ok: true, data: await updatePostJob(param(req, 'id'), {
      caption: typeof req.body?.caption === 'string' ? req.body.caption : undefined,
      hashtags: typeof req.body?.hashtags === 'string' ? req.body.hashtags : undefined,
      scheduledAt: req.body?.scheduledAt !== undefined ? (req.body.scheduledAt || null) : undefined,
      status: typeof req.body?.status === 'string' ? req.body.status : undefined,
      mediaId: typeof req.body?.mediaId === 'string' ? req.body.mediaId : undefined,
      mediaUrl: typeof req.body?.mediaUrl === 'string' ? req.body.mediaUrl : undefined
    }) })
  }))
  app.delete('/api/ldplayer/jobs/:id', asyncHandler(async (req, res) => {
    await deletePostJob(param(req, 'id'))
    res.json({ ok: true })
  }))
  app.post('/api/ldplayer/download', asyncHandler(async (req, res) => {
    const url = String(req.body?.url || '').trim()
    if (!url) return res.status(400).json({ ok: false, error: 'url is required' })
    try { new URL(url) } catch { return res.status(400).json({ ok: false, error: 'Invalid URL' }) }
    res.json({ ok: true, data: await downloadVideoFromUrl(url) })
  }))

  // LDPlayer runner / automation
  app.get('/api/ldplayer/runner/state', asyncHandler(async (_req, res) => {
    res.json({ ok: true, data: getRunnerState() })
  }))
  app.post('/api/ldplayer/runner/start', asyncHandler(async (_req, res) => {
    startRunner()
    res.json({ ok: true, data: getRunnerState() })
  }))
  app.post('/api/ldplayer/runner/stop', asyncHandler(async (_req, res) => {
    stopRunner()
    res.json({ ok: true, data: getRunnerState() })
  }))
  app.post('/api/ldplayer/runner/tick', asyncHandler(async (_req, res) => {
    res.json({ ok: true, data: await runTick() })
  }))
  app.post('/api/ldplayer/jobs/:id/run', asyncHandler(async (req, res) => {
    res.json({ ok: true, data: await runSingleJob(param(req, 'id')) })
  }))
  app.post('/api/ldplayer/emulators/:index/screenshot', asyncHandler(async (req, res) => {
    const index = parseInt(param(req, 'index'), 10)
    if (isNaN(index)) return res.status(400).json({ ok: false, error: 'Invalid index' })
    const screenshotPath = await takeScreenshot(index)
    res.json({ ok: true, data: { path: screenshotPath } })
  }))

  // Settings
  app.get('/api/settings', asyncHandler(async (_req, res) => res.json({ ok: true, data: await getSettings() })))
  app.post('/api/settings', asyncHandler(async (req, res) => {
    const { key, value } = req.body || {}
    if (!key || typeof key !== 'string') return res.status(400).json({ ok: false, error: 'key required' })
    await updateSetting(key, String(value ?? ''))
    res.json({ ok: true })
  }))

  // Meta OAuth
  app.get('/api/auth/meta/status', asyncHandler(async (_req, res) => {
    const configured = isMetaConfigured()
    res.json({
      ok: true,
      data: {
        ...getMetaCredentialStatus(),
        requiredScopes: REQUIRED_SCOPES,
        message: configured
          ? 'Meta app credentials detected. OAuth connect is enabled.'
          : 'Add your Meta App ID and App secret in Settings to connect Facebook accounts.'
      }
    })
  }))

  app.post('/api/auth/meta/credentials', asyncHandler(async (req, res) => {
    res.json({ ok: true, data: await saveMetaCredentials(req.body || {}) })
  }))
  app.delete('/api/auth/meta/credentials', asyncHandler(async (_req, res) => {
    res.json({ ok: true, data: await clearMetaCredentials() })
  }))

  // The window polls this, so a failed or cancelled login is shown right away.
  app.get('/api/auth/meta/attempt/:state', asyncHandler(async (req, res) => {
    const attempt = loginAttempts.get(param(req, 'state'))
    const expired = !attempt || (attempt.status === 'pending' && attempt.expiresAt < Date.now())
    res.json({ ok: true, data: expired
      ? { status: 'expired', message: 'This login took too long. Start again.' }
      : { status: attempt.status, message: attempt.message } })
  }))

  app.get('/api/auth/meta/login', asyncHandler(async (req, res) => {
    if (!isMetaConfigured()) {
      return res.status(400).json({
        ok: false,
        error: 'Add your Meta App ID and App secret in Settings to connect Facebook accounts.'
      })
    }

    const db = getDb()
    let accountId = typeof req.query.accountId === 'string' ? req.query.accountId : undefined
    if (!accountId) {
      const label = typeof req.query.accountName === 'string' && req.query.accountName.trim()
        ? req.query.accountName.trim()
        : `Meta Account ${new Date().toISOString().slice(0, 10)}`
      const account = await createAccountPlaceholder(label)
      accountId = account.id
    }

    const existing = await db.facebookAccount.findUnique({ where: { id: accountId }, select: { id: true } })
    if (!existing) return res.status(404).json({ ok: false, error: 'Account record not found' })

    const state = crypto.randomBytes(24).toString('base64url')
    const expiresAt = Date.now() + LOGIN_TTL_MS
    await db.oAuthState.deleteMany({ where: { expiresAt: { lt: new Date() } } })
    await db.oAuthState.create({ data: { state, accountId, expiresAt: new Date(expiresAt) } })
    for (const [key, value] of loginAttempts) if (value.expiresAt < Date.now()) loginAttempts.delete(key)
    loginAttempts.set(state, { status: 'pending', message: 'Waiting for you to finish in the browser.', expiresAt })

    await logAudit({
      accountId,
      action: 'oauth.login_started',
      message: 'Started Meta OAuth login flow'
    })

    res.json({ ok: true, data: { url: buildAuthorizationUrl(state), state, accountId } })
  }))

  app.get('/api/auth/meta/callback', asyncHandler(async (req, res) => {
    const db = getDb()
    const stateParam = typeof req.query.state === 'string' ? req.query.state : ''
    const oauthError = typeof req.query.error === 'string' ? req.query.error : ''

    if (oauthError) {
      finishLogin(stateParam, 'failed', 'The Facebook login was cancelled. Nothing was changed.')
      return res.status(400).type('html').send(callbackPage('Connection cancelled', oauthError, false))
    }
    if (!stateParam || typeof req.query.code !== 'string') {
      return res.status(400).type('html').send(callbackPage('Invalid callback', 'Missing state or authorization code.', false))
    }

    const stateRow = await db.oAuthState.findUnique({ where: { state: stateParam } })
    if (!stateRow || stateRow.usedAt || stateRow.expiresAt.getTime() < Date.now()) {
      return res.status(400).type('html').send(callbackPage('Invalid or expired state', 'Restart the connection from SuperReel.', false))
    }

    // Single use, even when the browser sends the callback twice at once.
    const claimed = await db.oAuthState.updateMany({ where: { id: stateRow.id, usedAt: null }, data: { usedAt: new Date() } })
    if (claimed.count !== 1) {
      return res.status(400).type('html').send(callbackPage('Already used', 'This login link was already used. Return to SuperReel.', false))
    }

    try {
      const short = await exchangeCodeForToken(req.query.code)
      let accessToken = short.accessToken
      try {
        accessToken = await exchangeForLongLivedToken(accessToken)
      } catch {
        // Some test/mock configurations do not support token exchange; keep the original token.
      }

      const info = await debugToken(accessToken)
      if (!info.isValid) throw new Error('Meta rejected the access token.')

      const identity = await fetchIdentity(accessToken)
      const accountId = stateRow.accountId || (await createAccountPlaceholder(identity.name || `Meta Account ${identity.id}`)).id

      await connectMetaAccount({
        accountId,
        accessToken,
        metaUserId: info.userId || identity.id,
        scopes: info.scopes,
        expiresAt: info.expiresAt,
        accountName: identity.name || undefined
      })

      let syncMessage = 'Account connected. Page synchronization will continue automatically.'
      try {
        const result = await syncAccountPages(accountId)
        syncMessage = `Account connected. ${result.count} authorized Page(s) synchronized.`
      } catch (err) {
        syncMessage = `Account connected, but Page synchronization failed: ${err instanceof Error ? err.message : String(err)}`
      }

      await logAudit({
        accountId,
        action: 'oauth.callback_success',
        message: syncMessage
      })

      finishLogin(stateParam, 'success', syncMessage)
      return res.type('html').send(callbackPage('Connection complete', syncMessage, true))
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      finishLogin(stateParam, 'failed', `Facebook login failed: ${message}`)
      await logAudit({
        accountId: stateRow.accountId,
        level: 'error',
        action: 'oauth.callback_failed',
        message
      })
      return res.status(400).type('html').send(callbackPage('Connection failed', message, false))
    }
  }))
}
