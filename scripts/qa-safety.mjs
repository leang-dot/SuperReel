// Checks the rules that protect the user's Pages: never post twice, never lie about
// a result, and let nobody but SuperReel use the local API. Run: npm run qa:safety
import http from 'node:http'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'
import { API, MOCK, api, apiRaw, appEnv, dbUrlFor, migrate, resetDb, seedAccountAndMedia, start, stopChild, summarize, waitFor } from './_qa-phase7-harness.mjs'

const { dbPath, url } = dbUrlFor('qa-safety.db')
const env = appEnv(url)
process.env.DATABASE_URL = url
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok) })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}
const post = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body || {}) })
const postRaw = (path, body) => apiRaw(path, { method: 'POST', body: JSON.stringify(body || {}) })
const mockState = async () => (await fetch(`${MOCK}/__state`)).json()
/** How often the mock made a Reel public with this text. */
const posted = async (text, pageId) => (await mockState()).reelList.filter((r) => r.published && r.description.includes(text) && (!pageId || r.pageId === pageId)).length
const localInput = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 16) // Asia/Phnom_Penh wall clock
const rawStatus = (headers, path = '/api/accounts') => new Promise((resolve, reject) => {
  http.get(`${API}${path}`, { headers }, (r) => { r.resume(); resolve(r.statusCode) }).on('error', reject)
})

let prisma, mock, app
const startApp = async () => {
  app = start('app', 'npm', ['run', 'dev'], env)
  await waitFor(`${API}/api/health`)
  await delay(1500)
}
const killApp = async () => {
  await new Promise((r) => spawn('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' }).on('exit', r))
  await delay(1500)
}
const jobDue = (id) => prisma.publishJob.update({ where: { id }, data: { scheduledAt: new Date(Date.now() - 1000) } })
const taskDue = (id) => prisma.automationTask.update({ where: { id }, data: { nextRunAt: new Date(Date.now() - 1000) } })
const runDue = async () => { // Waits out the app's own 15 second tick.
  for (let i = 0; i < 100; i++) {
    const r = await post('/api/schedule/run-due')
    if (!r.skipped) return r
    await delay(300)
  }
  throw new Error('The scheduler stayed busy')
}

try {
  await resetDb(dbPath)
  await migrate(url)
  prisma = new PrismaClient({ datasources: { db: { url } } })
  mock = start('mock', 'node', ['scripts/mock-meta.mjs'], env)
  await waitFor(`${MOCK}/__state`)
  await startApp()
  const { account, page, secondPage, failPage, image, video } = await seedAccountAndMedia('QA Safety', check)
  const reel = { accountId: account.id, pageIds: [page.id], contentType: 'reel', mediaIds: [video.id] }

  // --- Local API access
  const token = process.env.SUPERREEL_API_TOKEN
  check('API refuses a caller without the token', await rawStatus({}) === 401)
  check('API refuses a wrong token', await rawStatus({ 'X-SuperReel-Token': 'x'.repeat(token.length) }) === 401)
  check('API refuses another website', await rawStatus({ 'X-SuperReel-Token': token, Origin: 'https://evil.example' }) === 403)
  check('API refuses a rebound host name', await rawStatus({ 'X-SuperReel-Token': token, Host: 'evil.example:4310' }) === 403)
  check('API accepts its own window', await rawStatus({ 'X-SuperReel-Token': token, Origin: 'http://localhost:5173' }) === 200)
  check('media links work with the token only', await rawStatus({}, `/api/media/files/${image.id}/content?token=${token}`) === 200 && await rawStatus({}, `/api/media/files/${image.id}/content`) === 401)
  check('a query token does not open other routes', await rawStatus({}, `/api/accounts?token=${token}`) === 401)
  check('Meta credentials cannot be written through settings', (await postRaw('/api/settings', { key: 'meta.appSecret', value: 'x' })).status === 400)
  check('job answers contain no Page token', !JSON.stringify(await api('/api/publishing/jobs')).includes('encryptedPageToken'))

  // --- Slow case first, in the background: Facebook keeps processing for longer than we wait.
  const slowJob = await post('/api/publishing/jobs', { ...reel, caption: 'still working [STAYS_PROCESSING]' })
  const slowRun = post(`/api/publishing/jobs/${slowJob.id}/publish`, { confirm: true })

  // --- Automation never posts twice
  const base = { ...reel, mediaSelection: 'manual', scheduleType: 'recurring', recurrence: 'custom', intervalMinutes: 60, timezone: 'Asia/Phnom_Penh', enabled: true, retryCount: 0, retryDelayMinutes: 1 }
  const makeTask = (extra) => post('/api/automation/tasks', { ...base, startAt: localInput(Date.now() + 120_000), ...extra })
  const daily = await makeTask({ name: 'Once only', caption: 'QA-ONCE' })
  await taskDue(daily.id)
  for (let i = 0; i < 4; i++) { await post('/api/automation/run-due'); await runDue() }
  const dailyNow = await api(`/api/automation/tasks/${daily.id}`)
  check('a recurring task posts once per run', await posted('QA-ONCE') === 1, `posts=${await posted('QA-ONCE')}`)
  check('the next run is in the future', new Date(dailyNow.nextRunAt) > new Date(), dailyNow.nextRunAt)
  await prisma.automationTask.update({ where: { id: daily.id }, data: { startAt: new Date(Date.now() - 86_400_000) } })
  const past = await prisma.automationTask.findUnique({ where: { id: daily.id } })
  const renamed = await apiRaw(`/api/automation/tasks/${daily.id}`, { method: 'PATCH', body: JSON.stringify({ ...base, name: 'Renamed', caption: 'QA-ONCE', startAt: localInput(past.startAt.getTime()) }) })
  check('a running recurring task can be edited', renamed.status === 200 && renamed.body.data.nextRunAt === past.nextRunAt.toISOString(), renamed.body.error || '')

  const partial = await makeTask({ name: 'Partial', caption: 'QA-PARTIAL', pageIds: [page.id, failPage.id], retryCount: 1 })
  await taskDue(partial.id); await runDue()
  await taskDue(partial.id); await runDue()
  const runs = await prisma.automationTaskExecution.findMany({ where: { taskId: partial.id }, orderBy: { createdAt: 'asc' }, include: { publishJob: { include: { items: true } } } })
  check('a retry leaves out Pages that already have the post', runs.length === 2 && runs[1].publishJob.items.length === 1 && runs[1].publishJob.items[0].pageId === failPage.id, `runs=${runs.length}`)
  check('the good Page got one post', await posted('QA-PARTIAL', page.pageId) === 1)

  const paused = await makeTask({ name: 'Paused', caption: 'QA-PAUSED' })
  await taskDue(paused.id)
  while (!(await prisma.automationTaskExecution.count({ where: { taskId: paused.id } }))) { await post('/api/automation/run-due'); await delay(100) }
  await post(`/api/automation/tasks/${paused.id}/pause`)
  await runDue()
  const pausedNow = await api(`/api/automation/tasks/${paused.id}`)
  const pausedPosts = await posted('QA-PAUSED')
  check('Pause withdraws a queued post', pausedNow.status === 'paused' && pausedPosts === (pausedNow.executions[0].status === 'published' ? 1 : 0), `${pausedNow.executions[0].status}, posts=${pausedPosts}`)

  const approval = await makeTask({ name: 'Approval', caption: 'QA-APPROVAL', requiresApproval: true })
  await taskDue(approval.id); await runDue()
  const waiting = (await api(`/api/automation/tasks/${approval.id}`)).executions[0]
  check('an approval shows what will be posted', waiting.publishJob?.caption === 'QA-APPROVAL' && waiting.publishJob.media.length === 1)
  await post(`/api/automation/tasks/${approval.id}/pause`)
  check('resume keeps a waiting approval', (await post(`/api/automation/tasks/${approval.id}/resume`)).status === 'pending_approval')
  const both = await Promise.all([1, 2].map(() => postRaw(`/api/automation/tasks/${approval.id}/approve`, { executionId: waiting.id })))
  await runDue(); await runDue()
  check('approving twice posts once', both.filter((r) => r.status === 200).length === 1 && await posted('QA-APPROVAL') === 1)
  await taskDue(approval.id); await runDue()
  const second = (await api(`/api/automation/tasks/${approval.id}`)).executions[0]
  const rejected = await post(`/api/automation/tasks/${approval.id}/reject`, { executionId: second.id, reason: 'QA' })
  check('a rejected recurring task still has a next run', rejected.status === 'active' && new Date(rejected.nextRunAt) > new Date())

  // --- Honest results
  const publish = async (extra) => {
    const job = await post('/api/publishing/jobs', { ...reel, ...extra })
    return post(`/api/publishing/jobs/${job.id}/publish`, { confirm: true })
  }
  const twice = await post('/api/publishing/jobs', { ...reel, caption: 'QA-DOUBLE [SLOW]' })
  const clicks = await Promise.all([1, 2, 3].map(() => postRaw(`/api/publishing/jobs/${twice.id}/publish`, { confirm: true })))
  check('three clicks on Publish post once', clicks.filter((c) => c.status === 200).length === 1 && await posted('QA-DOUBLE') === 1)

  const dropped = await publish({ caption: 'QA-DROP [DROP_RESPONSE]' })
  check('a lost answer is not called a failure', dropped.status === 'Needs Verification', dropped.status)
  check('a lost answer cannot be retried blindly', (await postRaw(`/api/publishing/jobs/${dropped.id}/retry`, { confirm: true })).status === 400)
  await runDue()
  check('the Reel status then settles it', (await api(`/api/publishing/jobs/${dropped.id}`)).status === 'Published' && await posted('QA-DROP') === 1)

  const picture = await publish({ contentType: 'picture', mediaIds: [image.id], caption: 'QA-PIC [DROP_RESPONSE]' })
  check('a lost answer for a picture asks the user', picture.status === 'Needs Verification')
  const resolved = await post(`/api/publishing/jobs/${picture.id}/items/${picture.items[0].id}/resolve`, { published: false })
  check('the user can say it is not there and retry', resolved.status === 'Failed' && (await postRaw(`/api/publishing/jobs/${picture.id}/retry`, { confirm: true })).status === 200)

  const broken = await publish({ caption: 'QA-BROKEN [PROCESSING_ERROR]' })
  check('a Reel Facebook cannot process is a failure', broken.status === 'Failed' && /not supported/.test(broken.lastError), broken.lastError)

  // --- Scheduler
  const schedule = (extra) => post('/api/schedule', { ...reel, mode: 'schedule', timezone: 'Asia/Phnom_Penh', scheduledAt: localInput(Date.now() + 3600_000), ...extra })
  const limited = await schedule({ caption: 'QA-LIMIT [RATE_LIMIT]' })
  await jobDue(limited.id); await runDue()
  const limitedNow = await api(`/api/publishing/jobs/${limited.id}`)
  check('a rate limit waits and tries later', limitedNow.status === 'Scheduled' && new Date(limitedNow.scheduledAt) > new Date(), limitedNow.status)

  const tagged = await schedule({ caption: 'Hello', hashtags: '#one' })
  const edited = await apiRaw(`/api/schedule/${tagged.id}`, { method: 'PATCH', body: JSON.stringify({ ...reel, caption: tagged.caption, hashtags: tagged.hashtags, scheduledAt: localInput(new Date(tagged.scheduledAt).getTime()), timezone: tagged.timezone }) })
  check('saving again changes neither text nor time', edited.body.data?.caption === 'Hello' && edited.body.data?.hashtags === '#one' && edited.body.data?.scheduledAt === tagged.scheduledAt, edited.body.error || '')
  check('media of a scheduled post cannot be deleted', (await apiRaw(`/api/media/files/${video.id}`, { method: 'DELETE' })).status === 409)

  const when = localInput(Date.now() + 7200_000)
  const draft = await schedule({ mode: 'draft', caption: 'QA-DRAFT', scheduledAt: when })
  const listed = (await api('/api/schedule')).find((j) => j.id === draft.id)
  check('a draft keeps its time and is listed', listed?.status === 'Draft' && localInput(new Date(listed.scheduledAt).getTime()) === when)
  check('a draft can be published', (await post(`/api/publishing/jobs/${draft.id}/publish`, { confirm: true })).status === 'Published')

  // --- Login attempts
  const login = await api(`/api/auth/meta/login?accountId=${account.id}`)
  await fetch(`${API}/api/auth/meta/callback?error=access_denied&state=${login.state}`)
  check('a cancelled login is reported', (await api(`/api/auth/meta/attempt/${login.state}`)).status === 'failed')
  const login2 = await api(`/api/auth/meta/login?accountId=${account.id}`)
  const callbacks = await Promise.all([1, 2].map(() => globalThis.fetchWithoutToken(`${API}/api/auth/meta/callback?code=mock_code&state=${login2.state}`)))
  check('a login link works once', callbacks.filter((c) => c.ok).length === 1 && (await api(`/api/auth/meta/attempt/${login2.state}`)).status === 'success')

  const slow = await slowRun
  check('a Reel still processing is not called published', slow.status === 'Needs Verification', slow.status)
  await fetch(`${MOCK}/__finish-processing`)
  await runDue()
  check('it becomes published when Facebook finishes', (await api(`/api/publishing/jobs/${slowJob.id}`)).status === 'Published')

  // --- Crash and quit while a post is on its way
  const crash = await schedule({ caption: 'QA-CRASH [SLOW]', pageIds: [page.id, secondPage.id] })
  await jobDue(crash.id)
  void postRaw('/api/schedule/run-due').catch(() => undefined)
  while (!(await prisma.publishJobItem.count({ where: { jobId: crash.id, status: 'Uploading', platformPostId: { not: null } } }))) await delay(50)
  await delay(1000)
  await killApp()
  await startApp()
  for (let i = 0; i < 60 && (await api(`/api/publishing/jobs/${crash.id}`)).status !== 'Published'; i++) { await runDue(); await delay(500) }
  const afterCrash = await api(`/api/publishing/jobs/${crash.id}`)
  check('after a crash both Pages have exactly one post', await posted('QA-CRASH', page.pageId) === 1 && await posted('QA-CRASH', secondPage.pageId) === 1, `${afterCrash.status} ${afterCrash.items.map((i) => i.status).join()}`)

  const quitting = await schedule({ caption: 'QA-QUIT [SLOW]' })
  await jobDue(quitting.id)
  void postRaw('/api/schedule/run-due').catch(() => undefined)
  while (!(await prisma.publishJobItem.count({ where: { jobId: quitting.id, status: 'Uploading', platformPostId: { not: null } } }))) await delay(50)
  // Close the window as a user would; the process tree above it is npm and electron-vite.
  spawn('powershell', ['-NoProfile', '-Command', "Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -eq 'SuperReel' } | ForEach-Object { [void]$_.CloseMainWindow() }"], { stdio: 'ignore' })
  for (let i = 0; i < 60 && await fetch(`${API}/api/health`).then(() => true, () => false); i++) await delay(500)
  const quitJob = await prisma.publishJob.findUnique({ where: { id: quitting.id }, include: { items: true } })
  check('closing the app waits for the post and saves the result', quitJob.status === 'Published' && await posted('QA-QUIT') === 1, `${quitJob.status}`)
} catch (e) {
  check('safety run finished', false, e.stack || e.message)
} finally {
  await prisma?.$disconnect()
  await stopChild(app, 'app')
  await stopChild(mock, 'mock')
}
summarize(results)
process.exit(process.exitCode || 0)
