export const REQUIRED_SCOPES = [
  'pages_show_list',
  'pages_manage_posts',
  'pages_read_engagement',
  'pages_manage_metadata'
] as const

/** Supported by Meta until 2028-07-29. See https://developers.facebook.com/docs/graph-api/changelog */
export const GRAPH_API_VERSION = 'v25.0'

const RATE_LIMIT_CODES = [4, 17, 32, 341, 613]
const EXPIRED_TOKEN_SUBCODES = [458, 459, 460, 463, 464, 467]

export function isRateLimitCode(code: unknown): boolean {
  return RATE_LIMIT_CODES.includes(Number(code))
}

export class MetaApiError extends Error {
  code?: string
  subcode?: number
  type?: string

  constructor(message: string, details?: { code?: string; subcode?: number; type?: string }) {
    super(message)
    this.name = 'MetaApiError'
    this.code = details?.code
    this.subcode = details?.subcode
    this.type = details?.type
  }

  /** The user must log in again. Permission, rate-limit and network errors do not count. */
  get isExpiredToken(): boolean {
    return [102, 190].includes(Number(this.code)) || EXPIRED_TOKEN_SUBCODES.includes(Number(this.subcode))
  }

  get isRateLimited(): boolean {
    return isRateLimitCode(this.code)
  }

  get isTokenProblem(): boolean {
    if (this.code === 'OAuthException') return true
    if (this.subcode && [190, 200, 102, 463, 464].includes(this.subcode)) return true
    return /token|expired|revoked|permission|authorization/i.test(this.message)
  }
}

type MetaConfig = {
  appId: string
  appSecret: string
  redirectUri: string
  graphBase: string
  oauthBase: string
}

let savedCredentials: { appId: string; appSecret: string } | null = null

/** Credentials saved in Settings. Environment variables take priority over them. */
export function setSavedMetaCredentials(value: { appId: string; appSecret: string } | null): void {
  savedCredentials = value
}

export function getMetaCredentialSource(): 'environment' | 'app' | 'none' {
  if (process.env.META_APP_ID && process.env.META_APP_SECRET) return 'environment'
  return savedCredentials ? 'app' : 'none'
}

export function getMetaAppInfo(): { appId: string; redirectUri: string } {
  const c = getConfig()
  return { appId: c.appId, redirectUri: c.redirectUri }
}

function getConfig(): MetaConfig {
  const fromEnv = Boolean(process.env.META_APP_ID && process.env.META_APP_SECRET)
  return {
    appId: (fromEnv ? process.env.META_APP_ID : savedCredentials?.appId) || '',
    appSecret: (fromEnv ? process.env.META_APP_SECRET : savedCredentials?.appSecret) || '',
    redirectUri: process.env.META_REDIRECT_URI || 'http://localhost:4310/api/auth/meta/callback',
    graphBase: process.env.META_GRAPH_BASE_URL || `https://graph.facebook.com/${GRAPH_API_VERSION}`,
    oauthBase: process.env.META_OAUTH_BASE_URL || `https://www.facebook.com/${GRAPH_API_VERSION}/dialog/oauth`
  }
}

export function isMetaConfigured(): boolean {
  const c = getConfig()
  return Boolean(c.appId && c.appSecret && c.redirectUri)
}

export function buildAuthorizationUrl(state: string): string {
  const c = getConfig()
  if (!isMetaConfigured()) throw new Error('Meta app credentials are not configured.')

  const url = new URL(c.oauthBase)
  url.searchParams.set('client_id', c.appId)
  url.searchParams.set('redirect_uri', c.redirectUri)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', REQUIRED_SCOPES.join(','))
  url.searchParams.set('state', state)
  return url.toString()
}

function graphUrl(pathname: string, params: Record<string, string>): string {
  const c = getConfig()
  const url = new URL(`${c.graphBase}${pathname}`)
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) url.searchParams.set(key, value)
  }
  return url.toString()
}

async function graphGet<T = any>(pathname: string, params: Record<string, string>): Promise<T> {
  const res = await fetch(graphUrl(pathname, params), { method: 'GET' })
  let body: any
  try {
    body = await res.json()
  } catch {
    throw new MetaApiError(`Meta API returned an invalid response (${res.status}).`)
  }

  if (body?.error) {
    throw new MetaApiError(body.error.message || 'Meta API error', {
      code: body.error.code,
      subcode: body.error.error_subcode,
      type: body.error.type
    })
  }
  if (!res.ok) throw new MetaApiError(`Meta API request failed (${res.status}).`)
  return body as T
}

/** Asks Meta for an app token, which only works when the ID and secret match. */
export async function testMetaCredentials(appId: string, appSecret: string): Promise<void> {
  const data = await graphGet<{ access_token?: string }>('/oauth/access_token', {
    client_id: appId,
    client_secret: appSecret,
    grant_type: 'client_credentials'
  })
  if (!data.access_token) throw new MetaApiError('Meta did not accept these app credentials.')
}

export async function exchangeCodeForToken(code: string): Promise<{ accessToken: string; expiresIn?: number }> {
  const c = getConfig()
  const data = await graphGet<{ access_token?: string; expires_in?: number }>('/oauth/access_token', {
    client_id: c.appId,
    client_secret: c.appSecret,
    redirect_uri: c.redirectUri,
    code
  })
  if (!data.access_token) throw new MetaApiError('Meta did not return an access token.')
  return { accessToken: data.access_token, expiresIn: data.expires_in }
}

export async function exchangeForLongLivedToken(shortToken: string): Promise<string> {
  const c = getConfig()
  const data = await graphGet<{ access_token?: string }>('/oauth/access_token', {
    grant_type: 'fb_exchange_token',
    client_id: c.appId,
    client_secret: c.appSecret,
    fb_exchange_token: shortToken
  })
  return data.access_token || shortToken
}

export async function debugToken(token: string): Promise<{
  isValid: boolean
  userId?: string
  expiresAt?: number
  scopes: string[]
}> {
  const c = getConfig()
  const data = await graphGet<{
    data?: {
      is_valid?: boolean
      user_id?: string
      expires_at?: number
      scopes?: string[]
    }
  }>('/debug_token', {
    input_token: token,
    access_token: `${c.appId}|${c.appSecret}`
  })

  const info = data.data || {}
  return {
    isValid: Boolean(info.is_valid),
    userId: info.user_id,
    expiresAt: info.expires_at,
    scopes: Array.isArray(info.scopes) ? info.scopes : []
  }
}

export async function fetchIdentity(token: string): Promise<{ id: string; name: string }> {
  const data = await graphGet<{ id?: string; name?: string }>('/me', {
    fields: 'id,name',
    access_token: token
  })
  return { id: data.id || '', name: data.name || '' }
}

export type SyncedPage = {
  pageId: string
  pageName: string
  category?: string | null
  profilePictureUrl?: string | null
  pageToken?: string | null
}

export async function fetchAuthorizedPages(token: string): Promise<SyncedPage[]> {
  const pages: SyncedPage[] = []
  const seenCursors = new Set<string>()
  let after: string | null = null

  do {
    const params: Record<string, string> = {
      fields: 'id,name,category,access_token,picture{url}',
      limit: '100',
      access_token: token
    }
    if (after) {
      if (seenCursors.has(after)) break
      seenCursors.add(after)
      params.after = after
    }

    const response = await graphGet<{
      data?: Array<{
        id?: string
        name?: string
        category?: string
        access_token?: string
        picture?: { data?: { url?: string } }
      }>
      paging?: { cursors?: { after?: string }; next?: string }
    }>('/me/accounts', params)

    for (const item of response.data || []) {
      if (!item.id) continue
      pages.push({
        pageId: item.id,
        pageName: item.name || item.id,
        category: item.category || null,
        profilePictureUrl: item.picture?.data?.url || null,
        pageToken: item.access_token || null
      })
    }

    after = response.paging?.next ? response.paging?.cursors?.after || null : null
  } while (after)

  return pages
}

export function computePermissionStatus(grantedScopes: string[]): {
  granted: string[]
  missing: string[]
  isComplete: boolean
} {
  const granted = REQUIRED_SCOPES.filter((scope) => grantedScopes.includes(scope)) as string[]
  const missing = REQUIRED_SCOPES.filter((scope) => !grantedScopes.includes(scope)) as string[]
  return { granted, missing, isComplete: missing.length === 0 }
}

function graphBaseUrl(): string {
  return getConfig().graphBase
}

async function parseMetaResponse(res: Response): Promise<any> {
  let body: any
  try {
    body = await res.json()
  } catch {
    throw new MetaApiError(`Meta API returned an invalid response (${res.status}).`)
  }
  if (body?.error) {
    throw new MetaApiError(body.error.message || 'Meta API error', {
      code: body.error.code,
      subcode: body.error.error_subcode,
      type: body.error.type
    })
  }
  if (!res.ok) throw new MetaApiError(`Meta API request failed (${res.status}).`)
  return body
}

export async function graphPost<T = any>(pathname: string, params: Record<string, string | number | boolean | undefined>): Promise<T> {
  const body = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) body.set(k, String(v))
  }
  const res = await fetch(`${graphBaseUrl()}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  })
  return parseMetaResponse(res) as Promise<T>
}

export async function graphPostForm<T = any>(pathname: string, form: FormData): Promise<T> {
  const res = await fetch(`${graphBaseUrl()}${pathname}`, { method: 'POST', body: form })
  return parseMetaResponse(res) as Promise<T>
}

export async function graphDelete<T = any>(pathname: string, params: Record<string, string>): Promise<T> {
  const url = graphUrl(pathname, params)
  const res = await fetch(url, { method: 'DELETE' })
  return parseMetaResponse(res) as Promise<T>
}

export async function ruploadVideo(params: {
  uploadUrl: string
  accessToken: string
  filePath: string
  fileSize: number
}): Promise<{ success: boolean }> {
  const bytes = await (await import('fs/promises')).readFile(params.filePath)
  const res = await fetch(params.uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: `OAuth ${params.accessToken}`,
      offset: '0',
      file_size: String(params.fileSize),
      'Content-Type': 'application/octet-stream'
    },
    body: bytes
  })
  const body = await parseMetaResponse(res)
  if (!body?.success) throw new MetaApiError('Meta did not confirm video upload success.')
  return { success: true }
}

export async function publishPhotoToPage(params: {
  pageId: string
  pageToken: string
  filePath: string
  caption?: string
  published?: boolean
}): Promise<{ id: string; post_id?: string }> {
  const fs = await import('fs/promises')
  const path = await import('path')
  const bytes = await fs.readFile(params.filePath)
  const form = new FormData()
  form.set('access_token', params.pageToken)
  form.set('published', params.published === false ? 'false' : 'true')
  if (params.caption) form.set('message', params.caption)
  const ext = path.extname(params.filePath).toLowerCase()
  const type = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : 'image/jpeg'
  form.set('source', new Blob([bytes], { type }), path.basename(params.filePath))
  return graphPostForm<{ id: string; post_id?: string }>(`/${encodeURIComponent(params.pageId)}/photos`, form)
}

export async function publishMultiPhotoFeed(params: {
  pageId: string
  pageToken: string
  attachedMediaIds: string[]
  caption?: string
}): Promise<{ id: string }> {
  const payload: Record<string, string> = {
    access_token: params.pageToken
  }
  if (params.caption) payload.message = params.caption
  params.attachedMediaIds.forEach((id, idx) => {
    payload[`attached_media[${idx}]`] = JSON.stringify({ media_fbid: id })
  })
  return graphPost<{ id: string }>(`/${encodeURIComponent(params.pageId)}/feed`, payload)
}

export async function publishReelToPage(params: {
  pageId: string
  pageToken: string
  filePath: string
  fileSize: number
  description?: string
  videoState?: 'PUBLISHED'
  /** Called with the Meta video ID before anything is public, so it survives a crash. */
  onVideoCreated?: (videoId: string) => Promise<void>
  /** Called right before the request that makes the Reel public. */
  onCommit?: () => void
}): Promise<{ videoId: string; success: boolean }> {
  const start = await graphPost<{ video_id?: string; upload_url?: string }>(`/${encodeURIComponent(params.pageId)}/video_reels`, {
    upload_phase: 'start',
    access_token: params.pageToken
  })
  if (!start.video_id) throw new MetaApiError('Meta did not return a Reel video_id.')
  await params.onVideoCreated?.(start.video_id)
  const uploadUrl = start.upload_url || `https://rupload.facebook.com/video-upload/${GRAPH_API_VERSION}/${start.video_id}`
  await ruploadVideo({ uploadUrl, accessToken: params.pageToken, filePath: params.filePath, fileSize: params.fileSize })
  params.onCommit?.()
  const finish = await graphPost<{ success?: boolean; post_id?: string; id?: string }>(`/${encodeURIComponent(params.pageId)}/video_reels`, {
    video_id: start.video_id,
    upload_phase: 'finish',
    video_state: params.videoState || 'PUBLISHED',
    description: params.description,
    access_token: params.pageToken
  })
  if (!finish.success) throw new MetaApiError('Meta did not confirm Reel publish success.')
  return { videoId: start.video_id, success: true }
}

export type ReelState = { state: 'published' | 'failed' | 'processing'; message?: string }

/** Meta accepts a Reel before it has processed it, so "accepted" is not yet "published". */
export async function getReelState(videoId: string, pageToken: string): Promise<ReelState> {
  type Phase = { status?: string; publish_status?: string; error?: { message?: string } }
  const data = await graphGet<{ status?: {
    video_status?: string
    uploading_phase?: Phase
    processing_phase?: Phase
    publishing_phase?: Phase
  } }>(`/${encodeURIComponent(videoId)}`, { fields: 'status', access_token: pageToken })
  const status = data.status || {}
  const phases = [status.uploading_phase, status.processing_phase, status.publishing_phase]
  const failedPhase = phases.find((p) => p?.status === 'error' || p?.publish_status === 'error')
  if (failedPhase || ['error', 'expired', 'upload_failed'].includes(status.video_status || '')) {
    return { state: 'failed', message: failedPhase?.error?.message || `Facebook could not process this Reel (${status.video_status || 'error'}).` }
  }
  const publishing = status.publishing_phase
  if (publishing?.publish_status === 'published' || (!publishing?.publish_status && ['complete', 'completed'].includes(publishing?.status || ''))) {
    return { state: 'published' }
  }
  return { state: 'processing' }
}

export function getStoryPublishingCapability(): { supported: boolean; status: 'Requires Manual Action'; reason: string } {
  return {
    supported: false,
    status: 'Requires Manual Action',
    reason: 'Official Facebook Page Story publishing is not available through the Graph/Page API endpoints used by this app. SuperReel will not fake a Story publish. Create the content here, then publish manually in Facebook/Meta Business tools and record the outcome.'
  }
}

export async function metaGetWithToken<T = any>(pathname: string, token: string, params: Record<string, string> = {}): Promise<T> {
  return graphGet<T>(pathname, { ...params, access_token: token })
}

export async function getPageAccessToken(pageGraphId: string, userToken: string): Promise<string | null> {
  try {
    const data = await graphGet<{ access_token?: string }>(`/${encodeURIComponent(pageGraphId)}`, {
      fields: 'access_token',
      access_token: userToken
    })
    return data.access_token || null
  } catch {
    return null
  }
}
