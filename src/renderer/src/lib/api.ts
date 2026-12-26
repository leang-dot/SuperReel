const DEFAULT_PORT = 4310
let resolvedBase: string | null = null
let apiToken: string | null = null

/** The backend only answers requests that carry this launch's secret. */
async function getToken(): Promise<string> {
  if (!apiToken) {
    const fromApp = await window.desktop?.getApiToken?.().catch(() => '')
    apiToken = fromApp || String((import.meta as any).env?.VITE_SUPERREEL_API_TOKEN || '')
  }
  return apiToken || ''
}

async function getBase(): Promise<string> {
  if (resolvedBase) return resolvedBase
  const envBase = (import.meta as any).env?.VITE_SUPERREEL_API_BASE
  if (envBase && typeof envBase === 'string') {
    resolvedBase = envBase.endsWith('/') ? envBase.slice(0, -1) : envBase
    return resolvedBase
  }
  for (let i = 0; i < 20; i++) {
    try {
      const port = await window.desktop?.getBackendPort?.()
      if (port && Number.isFinite(port)) {
        resolvedBase = `http://127.0.0.1:${port}`
        return resolvedBase
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 250))
  }
  resolvedBase = `http://127.0.0.1:${DEFAULT_PORT}`
  return resolvedBase
}

export type MetaStatus = {
  configured: boolean
  message: string
  requiredScopes: string[]
  source: 'environment' | 'app' | 'none'
  appId: string
  redirectUri: string
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string }

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const base = await getBase()
  const token = await getToken()
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'X-SuperReel-Token': token, ...(init?.headers || {}) }
  }).catch(() => { throw new Error('SuperReel could not reach its local service. Restart the app if this continues.') })
  const json = await res.json().catch(() => ({ ok: false, error: 'Invalid JSON response' }))
  if (!res.ok || !json.ok) {
    throw new Error(json.error || `Request failed (${res.status})`)
  }
  return json.data as T
}

export const api = {
  health: () => request<any>('/api/health'),
  runtime: () => request<any>('/api/runtime'),
  dashboardStats: () => request<any>('/api/dashboard/stats'),
  analyticsOverview: (params?: Record<string, string | undefined>) => {
    const sp = new URLSearchParams()
    Object.entries(params || {}).forEach(([k, v]) => { if (v && v !== 'all') sp.set(k, v) })
    const qs = sp.toString()
    return request<any>(`/api/analytics/overview${qs ? `?${qs}` : ''}`)
  },
  analyticsSync: (params?: Record<string, string | undefined>) =>
    request<any>('/api/analytics/sync', { method: 'POST', body: JSON.stringify(params || {}) }),
  analyticsExportUrl: async (params?: Record<string, string | undefined>) => {
    const [base, token] = await Promise.all([getBase(), getToken()])
    const sp = new URLSearchParams({ token })
    Object.entries(params || {}).forEach(([k, v]) => { if (v && v !== 'all') sp.set(k, v) })
    const qs = sp.toString()
    return `${base}/api/analytics/export${qs ? `?${qs}` : ''}`
  },
  accounts: () => request<any[]>('/api/accounts'),
  account: (id: string) => request<any>(`/api/accounts/${id}`),
  createAccount: (accountName: string) =>
    request<any>('/api/accounts', { method: 'POST', body: JSON.stringify({ accountName }) }),
  deleteAccount: (id: string) => request<any>(`/api/accounts/${id}`, { method: 'DELETE' }),
  disconnectAccount: (id: string) => request<any>(`/api/accounts/${id}/disconnect`, { method: 'POST' }),
  syncAccount: (id: string) => request<{ count: number }>(`/api/accounts/${id}/sync`, { method: 'POST' }),
  accountPermissions: (id: string) => request<any>(`/api/accounts/${id}/permissions`),
  pages: (accountId?: string) => request<any[]>(`/api/pages${accountId ? `?accountId=${encodeURIComponent(accountId)}` : ''}`),
  folders: () => request<any[]>('/api/media/folders'),
  mediaFiles: (params?: { folderId?: string; type?: string; q?: string }) => {
    const sp = new URLSearchParams()
    if (params?.folderId) sp.set('folderId', params.folderId)
    if (params?.type) sp.set('type', params.type)
    if (params?.q) sp.set('q', params.q)
    const qs = sp.toString()
    return request<any[]>(`/api/media/files${qs ? `?${qs}` : ''}`)
  },
  scanMedia: (folderPath: string) => request<any>('/api/media/scan', { method: 'POST', body: JSON.stringify({ folderPath }) }),
  createMediaFolder: (folderName: string, parentId?: string | null) =>
    request<any>('/api/media/folders', { method: 'POST', body: JSON.stringify({ folderName, parentId: parentId || null }) }),
  renameMediaFolder: (id: string, folderName: string) =>
    request<any>(`/api/media/folders/${id}`, { method: 'PATCH', body: JSON.stringify({ folderName }) }),
  deleteMediaFolder: (id: string, deleteFromDisk = false) =>
    request<any>(`/api/media/folders/${id}${deleteFromDisk ? '?deleteFromDisk=true' : ''}`, { method: 'DELETE' }),
  importMediaFiles: (filePaths: string[], folderId?: string | null) =>
    request<{ imported: number; skipped: number; files: any[] }>('/api/media/import', {
      method: 'POST',
      body: JSON.stringify({ filePaths, folderId: folderId || null })
    }),
  uploadMediaFiles: (files: Array<{ name: string; mimeType: string; data: string }>, folderId?: string | null) =>
    request<{ imported: number; skipped: number; files: any[] }>('/api/media/upload', {
      method: 'POST',
      body: JSON.stringify({ files, folderId: folderId || null })
    }),
  mediaFile: (id: string) => request<any>(`/api/media/files/${id}`),
  mediaFileContentUrl: (id: string) => `${resolvedBase || 'http://127.0.0.1:4310'}/api/media/files/${id}/content?token=${encodeURIComponent(apiToken || '')}`,
  ensureBase: async () => { await Promise.all([getBase(), getToken()]) },
  updateMediaFile: (id: string, patch: any) =>
    request<any>(`/api/media/files/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteMediaFile: (id: string, deleteFromDisk = false) =>
    request<any>(`/api/media/files/${id}${deleteFromDisk ? '?deleteFromDisk=true' : ''}`, { method: 'DELETE' }),
  batchMediaFiles: (params: {
    ids: string[]
    action: 'delete' | 'move' | 'status' | 'tags'
    folderId?: string
    publishingStatus?: string
    tags?: string[] | string
    deleteFromDisk?: boolean
  }) => request<{ affected: number }>('/api/media/batch', { method: 'POST', body: JSON.stringify(params) }),
  schedule: (params?: { status?: string; contentType?: string; accountId?: string; pageId?: string; q?: string; from?: string; to?: string }) => {
    const sp = new URLSearchParams()
    if (params?.status) sp.set('status', params.status)
    if (params?.contentType) sp.set('contentType', params.contentType)
    if (params?.accountId) sp.set('accountId', params.accountId)
    if (params?.pageId) sp.set('pageId', params.pageId)
    if (params?.q) sp.set('q', params.q)
    if (params?.from) sp.set('from', params.from)
    if (params?.to) sp.set('to', params.to)
    const qs = sp.toString()
    return request<any[]>(`/api/schedule${qs ? `?${qs}` : ''}`)
  },
  createSchedule: (payload: any) => request<any>('/api/schedule', { method: 'POST', body: JSON.stringify(payload) }),
  updateSchedule: (id: string, payload: any) => request<any>(`/api/schedule/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  cancelSchedule: (id: string) => request<any>(`/api/schedule/${id}/cancel`, { method: 'POST' }),
  runDueSchedule: () => request<any>('/api/schedule/run-due', { method: 'POST' }),
  scheduleState: () => request<any>('/api/schedule/state'),
  recoverSchedule: () => request<any>('/api/schedule/recover', { method: 'POST' }),
  history: (params?: { status?: string; contentType?: string; accountId?: string; pageId?: string; q?: string; from?: string; to?: string }) => {
    const sp = new URLSearchParams()
    if (params?.status) sp.set('status', params.status)
    if (params?.contentType) sp.set('contentType', params.contentType)
    if (params?.accountId) sp.set('accountId', params.accountId)
    if (params?.pageId) sp.set('pageId', params.pageId)
    if (params?.q) sp.set('q', params.q)
    if (params?.from) sp.set('from', params.from)
    if (params?.to) sp.set('to', params.to)
    const qs = sp.toString()
    return request<any[]>(`/api/history${qs ? `?${qs}` : ''}`)
  },
  publishCapabilities: () => request<any>('/api/publishing/capabilities'),
  publishJobs: (params?: { status?: string; contentType?: string; accountId?: string; pageId?: string; q?: string; from?: string; to?: string }) => {
    const sp = new URLSearchParams()
    if (params?.status) sp.set('status', params.status)
    if (params?.contentType) sp.set('contentType', params.contentType)
    if (params?.accountId) sp.set('accountId', params.accountId)
    if (params?.pageId) sp.set('pageId', params.pageId)
    if (params?.q) sp.set('q', params.q)
    if (params?.from) sp.set('from', params.from)
    if (params?.to) sp.set('to', params.to)
    const qs = sp.toString()
    return request<any[]>(`/api/publishing/jobs${qs ? `?${qs}` : ''}`)
  },
  publishJob: (id: string) => request<any>(`/api/publishing/jobs/${id}`),
  createPublishJob: (payload: any) => request<any>('/api/publishing/jobs', { method: 'POST', body: JSON.stringify(payload) }),
  publishJobNow: (id: string, confirm = true) => request<any>(`/api/publishing/jobs/${id}/publish`, { method: 'POST', body: JSON.stringify({ confirm }) }),
  retryPublishJob: (id: string, confirm = true) => request<any>(`/api/publishing/jobs/${id}/retry`, { method: 'POST', body: JSON.stringify({ confirm }) }),
  resolvePublishItem: (jobId: string, itemId: string, published: boolean) =>
    request<any>(`/api/publishing/jobs/${jobId}/items/${itemId}/resolve`, { method: 'POST', body: JSON.stringify({ published }) }),
  cancelPublishJob: (id: string) => request<any>(`/api/publishing/jobs/${id}/cancel`, { method: 'POST' }),
  markStoryManualComplete: (id: string, note?: string) => request<any>(`/api/publishing/jobs/${id}/mark-manual-complete`, { method: 'POST', body: JSON.stringify({ note: note || '' }) }),
  tasks: () => request<any[]>('/api/tasks'),
  automationState: () => request<any>('/api/automation/state'),
  runAutomationNow: () => request<any>('/api/automation/run-due', { method: 'POST' }),
  automationTasks: (params?: { status?: string; contentType?: string; accountId?: string; pageId?: string; q?: string }) => {
    const sp = new URLSearchParams()
    if (params?.status) sp.set('status', params.status)
    if (params?.contentType) sp.set('contentType', params.contentType)
    if (params?.accountId) sp.set('accountId', params.accountId)
    if (params?.pageId) sp.set('pageId', params.pageId)
    if (params?.q) sp.set('q', params.q)
    const qs = sp.toString()
    return request<any[]>(`/api/automation/tasks${qs ? `?${qs}` : ''}`)
  },
  automationTask: (id: string) => request<any>(`/api/automation/tasks/${id}`),
  createAutomationTask: (payload: any) => request<any>('/api/automation/tasks', { method: 'POST', body: JSON.stringify(payload) }),
  updateAutomationTask: (id: string, payload: any) => request<any>(`/api/automation/tasks/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteAutomationTask: (id: string) => request<any>(`/api/automation/tasks/${id}`, { method: 'DELETE' }),
  automationTaskAction: (id: string, action: 'start' | 'pause' | 'resume' | 'stop', payload?: any) =>
    request<any>(`/api/automation/tasks/${id}/${action}`, { method: 'POST', body: JSON.stringify(payload || {}) }),
  approveAutomationExecution: (id: string, executionId: string, note?: string) =>
    request<any>(`/api/automation/tasks/${id}/approve`, { method: 'POST', body: JSON.stringify({ executionId, note: note || '' }) }),
  rejectAutomationExecution: (id: string, executionId: string, reason: string) =>
    request<any>(`/api/automation/tasks/${id}/reject`, { method: 'POST', body: JSON.stringify({ executionId, reason }) }),
  automationExecutions: (params?: { taskId?: string; pageId?: string; status?: string; accountId?: string; from?: string; to?: string; q?: string }) => {
    const sp = new URLSearchParams()
    Object.entries(params || {}).forEach(([k, v]) => { if (v) sp.set(k, v) })
    const qs = sp.toString()
    return request<any[]>(`/api/automation/executions${qs ? `?${qs}` : ''}`)
  },
  automationExecution: (id: string) => request<any>(`/api/automation/executions/${id}`),
  automationNotifications: (params?: { status?: string; taskId?: string }) => {
    const sp = new URLSearchParams()
    if (params?.status) sp.set('status', params.status)
    if (params?.taskId) sp.set('taskId', params.taskId)
    const qs = sp.toString()
    return request<{ items: any[]; unread: number }>(`/api/automation/notifications${qs ? `?${qs}` : ''}`)
  },
  markAutomationNotificationRead: (id: string) => request<any>(`/api/automation/notifications/${id}/read`, { method: 'POST' }),
  markAllAutomationNotificationsRead: () => request<any>('/api/automation/notifications/read-all', { method: 'POST' }),
  settings: () => request<Record<string, string>>('/api/settings'),
  updateSetting: (key: string, value: string) =>
    request<any>('/api/settings', { method: 'POST', body: JSON.stringify({ key, value }) }),
  metaAuthStatus: () => request<MetaStatus>('/api/auth/meta/status'),
  saveMetaCredentials: (appId: string, appSecret: string) =>
    request<any>('/api/auth/meta/credentials', { method: 'POST', body: JSON.stringify({ appId, appSecret }) }),
  clearMetaCredentials: () => request<any>('/api/auth/meta/credentials', { method: 'DELETE' }),
  metaLoginAttempt: (state: string) =>
    request<{ status: 'pending' | 'success' | 'failed' | 'expired'; message: string }>(`/api/auth/meta/attempt/${encodeURIComponent(state)}`),
  metaLogin: (params?: { accountId?: string; accountName?: string }) => {
    const sp = new URLSearchParams()
    if (params?.accountId) sp.set('accountId', params.accountId)
    if (params?.accountName) sp.set('accountName', params.accountName)
    const qs = sp.toString()
    return request<{ url: string; state: string; accountId: string }>(`/api/auth/meta/login${qs ? `?${qs}` : ''}`)
  },
  selectedPages: () => request<string[]>('/api/selection/pages'),
  setSelectedPages: (pageIds: string[]) =>
    request<string[]>('/api/selection/pages', { method: 'POST', body: JSON.stringify({ pageIds }) }),

  // LDPlayer
  ldSetup: () => request<{ installed: boolean; consolePath: string | null; version: string | null }>('/api/ldplayer/setup'),
  ldSetPath: (consolePath: string) => request<any>('/api/ldplayer/setup', { method: 'POST', body: JSON.stringify({ consolePath }) }),
  ldEmulators: () => request<any[]>('/api/ldplayer/emulators'),
  ldSyncEmulators: () => request<any[]>('/api/ldplayer/emulators/sync', { method: 'POST' }),
  ldLaunchEmulator: (index: number) => request<any>(`/api/ldplayer/emulators/${index}/launch`, { method: 'POST' }),
  ldQuitEmulator: (index: number) => request<any>(`/api/ldplayer/emulators/${index}/quit`, { method: 'POST' }),
  ldLinkAccount: (emulatorId: string, accountId: string | null) =>
    request<any>(`/api/ldplayer/emulators/${emulatorId}/link`, { method: 'POST', body: JSON.stringify({ accountId }) }),
  ldJobs: (params?: { emulatorId?: string; pageId?: string; status?: string }) => {
    const sp = new URLSearchParams()
    if (params?.emulatorId) sp.set('emulatorId', params.emulatorId)
    if (params?.pageId) sp.set('pageId', params.pageId)
    if (params?.status) sp.set('status', params.status)
    const qs = sp.toString()
    return request<any[]>(`/api/ldplayer/jobs${qs ? `?${qs}` : ''}`)
  },
  ldCreateJob: (payload: { emulatorId: string; pageId: string; mediaId?: string | null; mediaUrl?: string | null; caption?: string; hashtags?: string; scheduledAt?: string | null; postMethod?: string }) =>
    request<any>('/api/ldplayer/jobs', { method: 'POST', body: JSON.stringify(payload) }),
  ldUpdateJob: (id: string, patch: any) =>
    request<any>(`/api/ldplayer/jobs/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  ldDeleteJob: (id: string) => request<any>(`/api/ldplayer/jobs/${id}`, { method: 'DELETE' }),
  ldDownloadVideo: (url: string) => request<{ filePath: string; filename: string }>('/api/ldplayer/download', { method: 'POST', body: JSON.stringify({ url }) }),
  ldRunnerState: () => request<{ running: boolean; processing: boolean; lastTickAt: string | null; lastError: string | null; processed: number; failed: number }>('/api/ldplayer/runner/state'),
  ldRunnerStart: () => request<any>('/api/ldplayer/runner/start', { method: 'POST' }),
  ldRunnerStop: () => request<any>('/api/ldplayer/runner/stop', { method: 'POST' }),
  ldRunnerTick: () => request<{ processed: number; skipped: number; errors: number }>('/api/ldplayer/runner/tick', { method: 'POST' }),
  ldRunJob: (id: string) => request<{ success: boolean; error?: string; steps?: string[] }>(`/api/ldplayer/jobs/${id}/run`, { method: 'POST' }),
  ldScreenshot: (index: number) => request<{ path: string }>(`/api/ldplayer/emulators/${index}/screenshot`, { method: 'POST' }),

  browserSessions: () => request<any[]>('/api/browser/sessions'),
  browserState: () => request<{ scrolling: string[]; paused: string[]; sessions: number }>('/api/browser/state'),
  createBrowserSession: (params: { sessionName: string; accountId?: string | null }) =>
    request<any>('/api/browser/sessions', {
      method: 'POST',
      body: JSON.stringify(params)
    }),
  closeBrowserSession: (id: string) =>
    request<any>(`/api/browser/sessions/${id}`, { method: 'DELETE' }),
  createBrowserTab: (params: { sessionId: string; tabName: string; url: string; pageRef?: string | null }) =>
    request<any>(`/api/browser/sessions/${params.sessionId}/tabs`, {
      method: 'POST',
      body: JSON.stringify({
        tabName: params.tabName,
        url: params.url,
        pageRef: params.pageRef || null
      })
    }),
  closeBrowserTab: (id: string) => request<any>(`/api/browser/tabs/${id}`, { method: 'DELETE' }),
  refreshBrowserTab: (id: string) => request<any>(`/api/browser/tabs/${id}/refresh`, { method: 'POST' }),
  switchBrowserTab: (id: string) => request<any>(`/api/browser/tabs/${id}/switch`, { method: 'POST' }),
  renameBrowserTab: (id: string, tabName: string) =>
    request<any>(`/api/browser/tabs/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ tabName })
    }),
  scrollBrowserTab: (
    id: string,
    params: { action: 'once' | 'start' | 'pause' | 'resume' | 'stop'; direction?: 'up' | 'down'; amount?: number }
  ) => request<{ scrolling: boolean; paused: boolean }>(`/api/browser/tabs/${id}/scroll`, {
    method: 'POST',
    body: JSON.stringify(params)
  }),
  browserStopAll: () => request<{ stoppedScrolls: number; stoppedPages: number }>('/api/browser/stop-all', { method: 'POST' })
}
