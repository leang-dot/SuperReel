import http from 'node:http'

const PORT = Number(process.env.MOCK_META_PORT || 4399)
const scopes = ['pages_show_list', 'pages_manage_posts', 'pages_read_engagement', 'pages_manage_metadata']
const state = { reels: new Map(), photos: [], feedPosts: [] }
const tokenUsers = new Map()
let userSeq = 0
function allocateUserId() {
  userSeq += 1
  return `mock_user_${userSeq}`
}
function userIdForToken(token) {
  return tokenUsers.get(token) || 'mock_user_123'
}

function json(res, body, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks)))
  })
}

function parseForm(buf) {
  const params = new URLSearchParams(buf.toString('utf8'))
  return Object.fromEntries(params.entries())
}

function err(message, code = 100, subcode) {
  return { error: { message, type: 'OAuthException', code, ...(subcode ? { error_subcode: subcode } : {}) } }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`)
  const p = url.pathname.replace(/^\/v\d+\.\d+/, '')

  if (p === '/oauth/access_token') {
    if (url.searchParams.get('grant_type') === 'client_credentials') {
      if (url.searchParams.get('client_secret') === 'wrong_secret') return json(res, err('Error validating client secret.', 1), 400)
      return json(res, { access_token: 'mock_app_token', token_type: 'bearer' })
    }
    if (url.searchParams.get('grant_type') === 'fb_exchange_token') {
      const shortToken = url.searchParams.get('fb_exchange_token') || ''
      const userId = tokenUsers.get(shortToken) || allocateUserId()
      const longToken = `mock_long_lived_token_${userId}`
      tokenUsers.set(longToken, userId)
      return json(res, { access_token: longToken, token_type: 'bearer', expires_in: 5184000 })
    }
    if (url.searchParams.get('code')) {
      const userId = allocateUserId()
      const shortToken = `mock_short_lived_token_${userId}`
      tokenUsers.set(shortToken, userId)
      return json(res, { access_token: shortToken, token_type: 'bearer', expires_in: 3600 })
    }
    return json(res, err('Missing code', 400), 400)
  }

  if (p === '/debug_token') {
    const token = url.searchParams.get('input_token') || ''
    if (token.includes('expired')) return json(res, { data: { is_valid: false, error: { code: 190, message: 'Expired' } } })
    return json(res, { data: { is_valid: true, user_id: userIdForToken(token), expires_at: Math.floor(Date.now() / 1000) + 60 * 24 * 60 * 60, scopes } })
  }

  if (p === '/me') return json(res, { id: userIdForToken(url.searchParams.get('access_token') || ''), name: 'QA Meta Account' })

  if (p === '/me/accounts') {
    return json(res, {
      data: [
        { id: 'mock_page_1', name: 'QA Page Alpha', category: 'Business', access_token: 'mock_page_token_1', picture: { data: { url: 'https://example.invalid/qa-page-alpha.png' } } },
        { id: 'mock_page_2', name: 'QA Page Beta', category: 'Brand', access_token: 'mock_page_token_2', picture: { data: { url: 'https://example.invalid/qa-page-beta.png' } } },
        { id: 'mock_page_fail', name: 'QA Page Fail', category: 'Test', access_token: 'mock_page_token_fail', picture: { data: { url: 'https://example.invalid/qa-page-fail.png' } } }
      ],
      paging: { cursors: { after: 'done' }, next: null }
    })
  }

  // Reel publishing: POST /{page-id}/video_reels
  const reelMatch = p.match(/^\/([^/]+)\/video_reels$/)
  if (reelMatch && req.method === 'POST') {
    const pageId = reelMatch[1]
    const body = parseForm(await readBody(req))
    if (body.access_token === 'expired_token') return json(res, err('Access token has expired', 190, 463), 400)
    if (pageId === 'mock_page_fail' || (body.description || '').includes('[PAGE_FAIL]')) return json(res, err('Mock page publishing failure', 368), 400)
    if ((body.description || '').includes('[PERMISSION_ERROR]')) return json(res, err('Missing permission', 200), 400)
    if (body.upload_phase === 'start') {
      const videoId = `mock_reel_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
      const uploadUrl = `http://127.0.0.1:${PORT}/rupload/${videoId}`
      state.reels.set(videoId, { pageId, description: body.description || '', uploaded: false, uploadUrl })
      return json(res, { video_id: videoId, upload_url: uploadUrl })
    }
    if (body.upload_phase === 'finish') {
      const videoId = body.video_id
      const rec = state.reels.get(videoId)
      if (!rec) return json(res, err('Unknown video_id', 100), 400)
      if (!rec.uploaded) return json(res, err('Video was not uploaded', 1363030), 400)
      // allow test hooks from finish description (description is sent at finish in Graph API)
      if (body.description) rec.description = body.description
      if ((rec.description || '').includes('[FAIL_UPLOAD]')) return json(res, err('Mock upload failure', 1363008), 500)
      if ((rec.description || '').includes('[FAIL_FINISH]')) return json(res, err('Mock finish failure', 2), 500)
      rec.finishes = (rec.finishes || 0) + 1
      if (rec.description.includes('[RATE_LIMIT]')) return json(res, err('Application request limit reached', 4), 400)
      rec.published = true
      rec.postId = `post_${videoId}`
      // The post is made, but the answer never arrives.
      if (rec.description.includes('[DROP_RESPONSE]')) return req.socket.destroy()
      if (rec.description.includes('[SLOW]')) await new Promise((r) => setTimeout(r, 6000))
      return json(res, { success: true, post_id: rec.postId })
    }
    return json(res, err('Unsupported upload_phase', 100), 400)
  }

  // Reel status: GET /{video-id}?fields=status
  const statusId = p.slice(1)
  if (req.method === 'GET' && state.reels.has(statusId)) {
    const rec = state.reels.get(statusId)
    const text = rec.description || ''
    const processing = text.includes('[STAYS_PROCESSING]') && !state.processingDone
    const failed = text.includes('[PROCESSING_ERROR]')
    return json(res, { id: statusId, status: {
      video_status: failed ? 'error' : processing ? 'processing' : 'ready',
      uploading_phase: { status: 'complete' },
      processing_phase: failed ? { status: 'error', error: { message: 'Mock: the video format is not supported' } } : { status: processing ? 'in_progress' : 'complete' },
      publishing_phase: failed || processing ? { status: 'not_started' } : { status: 'complete', publish_status: 'published' }
    } })
  }

  // Rupload endpoint
  const ruploadMatch = p.match(/^\/rupload\/([^/]+)$/)
  if (ruploadMatch && req.method === 'POST') {
    const videoId = ruploadMatch[1]
    const rec = state.reels.get(videoId)
    const buf = await readBody(req)
    if (!rec) return json(res, err('Unknown upload session', 100), 404)
    if ((rec.description || '').includes('[FAIL_UPLOAD]')) return json(res, err('Mock upload failure', 1363008), 500)
    if (!buf.length) return json(res, err('Empty upload', 1363002), 400)
    rec.uploaded = true
    rec.bytes = buf.length
    return json(res, { success: true })
  }

  // Photo publish: POST /{page-id}/photos
  const photoMatch = p.match(/^\/([^/]+)\/photos$/)
  if (photoMatch && req.method === 'POST') {
    const pageId = photoMatch[1]
    const buf = await readBody(req)
    const text = buf.toString('latin1')
    if (text.includes('expired_token')) return json(res, err('Access token has expired', 190, 463), 400)
    if (pageId === 'mock_page_fail' || text.includes('[PAGE_FAIL]')) return json(res, err('Mock photo publish failure', 324), 400)
    if (text.includes('[PERMISSION_ERROR]')) return json(res, err('Missing permission', 200), 400)
    if (text.includes('[INVALID_MEDIA]')) return json(res, err('Invalid image format', 324), 400)
    const id = `mock_photo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    const published = !text.includes('name="published"\r\n\r\nfalse') && !text.includes('published=false')
    state.photos.push({ id, pageId, published, text: text.match(/\[QA:[^\]]+\]/)?.[0] })
    if (text.includes('[DROP_RESPONSE]')) return req.socket.destroy()
    return json(res, { id, post_id: published ? `post_${id}` : undefined })
  }

  // Feed publish for multi-photo: POST /{page-id}/feed
  const feedMatch = p.match(/^\/([^/]+)\/feed$/)
  if (feedMatch && req.method === 'POST') {
    const pageId = feedMatch[1]
    const body = parseForm(await readBody(req))
    if (body.access_token === 'expired_token') return json(res, err('Access token has expired', 190, 463), 400)
    if (pageId === 'mock_page_fail' || (body.message || '').includes('[PAGE_FAIL]')) return json(res, err('Mock feed publish failure', 1), 400)
    if ((body.message || '').includes('[PERMISSION_ERROR]')) return json(res, err('Missing permission', 200), 400)
    const id = `mock_feed_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    state.feedPosts.push({ id, pageId, body })
    return json(res, { id })
  }

  if (p === '/oauth/authorize') {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    return res.end('<h1>Mock Meta authorize endpoint</h1>')
  }

  // Page insights (Phase 8 analytics)
  const insightsMatch = p.match(/^\/([^/]+)\/insights$/)
  if (insightsMatch && req.method === 'GET') {
    const pageId = insightsMatch[1]
    const token = url.searchParams.get('access_token') || ''
    const metric = url.searchParams.get('metric') || ''
    const period = url.searchParams.get('period') || 'day'
    if (token === 'expired_token') return json(res, err('Access token has expired', 190, 463), 400)
    if (metric.includes('permission_denied')) return json(res, err('Missing required permission for this metric', 200, 200), 403)
    if (metric.includes('unsupported')) return json(res, err('Unsupported metric for this Page', 100, 3001), 400)
    if (metric.includes('rate_limit')) return json(res, err('Application request limit reached', 4, 17), 429)
    const since = Number(url.searchParams.get('since') || Math.floor(Date.now()/1000) - 86400)
    const until = Number(url.searchParams.get('until') || Math.floor(Date.now()/1000))
    // deterministic synthetic values (NOT real Meta data, only for mock server)
    const base = pageId === 'mock_page_2' ? 20 : pageId === 'mock_page_fail' ? 0 : 100
    const metricBase = metric === 'page_impressions' ? base : metric === 'page_impressions_unique' ? Math.floor(base * 0.7) : metric === 'page_post_engagements' ? Math.floor(base * 0.2) : metric === 'page_follows' ? Math.floor(base * 0.05) : metric === 'page_daily_follows_unique' ? Math.floor(base * 0.03) : Math.floor(base * 0.4)
    const days = Math.max(1, Math.round((until - since) / 86400))
    const values = []
    for (let i = 0; i < days; i++) {
      const day = new Date((since + i * 86400) * 1000).toISOString().slice(0, 10) + 'T08:00:00+0000'
      values.push({ value: metricBase, end_time: day })
    }
    return json(res, { data: [{ name: metric, period, values, title: metric, description: 'Mock ' + metric, id: pageId + '/insights/' + metric + '/' + period }], paging: { previous: null, next: null } })
  }

  if (p === '/__state') return json(res, { ...state, reelList: [...state.reels.entries()].map(([id, r]) => ({ id, ...r })) })
  if (p === '/__finish-processing') { state.processingDone = true; return json(res, { ok: true }) }

  return json(res, err('Not found', 404), 404)
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`mock meta listening on http://127.0.0.1:${PORT}`)
})
