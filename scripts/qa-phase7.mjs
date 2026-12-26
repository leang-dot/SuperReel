import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'
import {
  API,
  MOCK,
  api,
  apiRaw,
  appEnv,
  dbUrlFor,
  migrate,
  resetDb,
  seedAccountAndMedia,
  start,
  stopChild,
  summarize,
  waitFor
} from './_qa-phase7-harness.mjs'

const { dbPath, url: DATABASE_URL } = dbUrlFor('phase7-backend.db')
const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`)
}

function futureIso(minutes = 90) {
  return new Date(Date.now() + minutes * 60_000).toISOString()
}

let mock = null
let app = null
let prisma = null

async function createTask(input) {
  return api('/api/automation/tasks', { method: 'POST', body: JSON.stringify(input) })
}

async function makeDue(taskId, minutesAgo = 2) {
  const when = new Date(Date.now() - minutesAgo * 60_000)
  await prisma.automationTask.update({ where: { id: taskId }, data: { nextRunAt: when, scheduledAt: when, startAt: when } })
}

async function latestExecution(taskId) {
  return prisma.automationTaskExecution.findFirst({ where: { taskId }, orderBy: { createdAt: 'desc' } })
}

async function forceJobDue(jobId) {
  await prisma.publishJob.update({ where: { id: jobId }, data: { scheduledAt: new Date(Date.now() - 1000), lockedAt: null } })
}

async function mockState() {
  const res = await fetch(`${MOCK}/__state`)
  return res.json().catch(() => ({}))
}

try {
  await resetDb(dbPath)
  await migrate(DATABASE_URL)
  prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } })

  mock = start('mock', 'node', ['scripts/mock-meta.mjs'], { MOCK_META_PORT: '4399' })
  await waitFor(`${MOCK}/__state`, 30_000)
  app = start('app', 'npm', ['run', 'dev'], appEnv(DATABASE_URL))
  await waitFor(`${API}/api/health`, 120_000)
  await delay(2000)

  const tables = await prisma.$queryRaw`SELECT name FROM sqlite_master WHERE type='table' AND name IN ('AutomationTaskPage','AutomationTaskExecution','AutomationNotification')`
  check('Phase 7 migration creates execution/history/notification tables', tables.length === 3, JSON.stringify(tables))

  const seeded = await seedAccountAndMedia('Phase7 Backend', check)
  if (!seeded?.account?.id || !seeded?.page?.id) throw new Error('Phase 7 QA seed failed: missing account/page')
  const base = {
    accountId: seeded.account.id,
    pageIds: [seeded.page.id],
    contentType: 'picture',
    mediaSelection: 'manual',
    mediaIds: [seeded.image.id],
    scheduleType: 'one_time',
    scheduledAt: futureIso(),
    timezone: 'Asia/Phnom_Penh',
    retryCount: 1,
    retryDelayMinutes: 1,
    requiresApproval: false,
    enabled: true
  }

  const invalidName = await apiRaw('/api/automation/tasks', { method: 'POST', body: JSON.stringify({ ...base, name: '' }) })
  check('task builder rejects missing name', invalidName.status === 400, `HTTP ${invalidName.status}`)
  const invalidAccount = await apiRaw('/api/automation/tasks', { method: 'POST', body: JSON.stringify({ ...base, name: 'Bad account', accountId: 'missing' }) })
  check('task builder rejects invalid account', invalidAccount.status === 400 || invalidAccount.status === 404, `HTTP ${invalidAccount.status}`)
  const invalidPages = await apiRaw('/api/automation/tasks', { method: 'POST', body: JSON.stringify({ ...base, name: 'No pages', pageIds: [] }) })
  check('task builder rejects empty Page selection', invalidPages.status === 400, `HTTP ${invalidPages.status}`)
  const invalidRecurrence = await apiRaw('/api/automation/tasks', { method: 'POST', body: JSON.stringify({ ...base, name: 'Bad recurrence', scheduleType: 'recurring', startAt: futureIso(), recurrence: 'yearly' }) })
  check('task builder rejects invalid recurrence', invalidRecurrence.status === 400, `HTTP ${invalidRecurrence.status}`)

  const created = await createTask({ ...base, name: 'QA picture task', description: 'Phase 7 builder validation' })
  check('task create returns full Phase 7 record', created.id && created.status === 'active' && created.contentType === 'picture', `${created.status}/${created.contentType}`)
  const stored = await prisma.automationTask.findUnique({ where: { id: created.id }, include: { pages: true } })
  check('task config persists in SQLite', Boolean(stored?.nextRunAt && stored.pages.length === 1), `pages=${stored?.pages?.length || 0}`)

  const updated = await api(`/api/automation/tasks/${created.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ ...base, name: 'QA picture task updated', pageIds: [seeded.page.id, seeded.secondPage.id] })
  })
  check('task can be edited', updated.name === 'QA picture task updated' && updated.pages.length === 2, `${updated.name}/${updated.pages.length}`)

  await api(`/api/automation/tasks/${created.id}/pause`, { method: 'POST' })
  check('pause changes task status', (await api(`/api/automation/tasks/${created.id}`)).status === 'paused')
  await api(`/api/automation/tasks/${created.id}/resume`, { method: 'POST' })
  check('resume restores active status', (await api(`/api/automation/tasks/${created.id}`)).status === 'active')

  // Successful due execution through the existing Phase 6 scheduler/publish flow.
  const success = await createTask({ ...base, name: 'QA due success', pageIds: [seeded.page.id], caption: `phase7 success ${Date.now()}` })
  await makeDue(success.id)
  const tick = await api('/api/automation/run-due', { method: 'POST' })
  check('automation tick claims due tasks', tick.prepared >= 1, JSON.stringify(tick))
  const successExec = await latestExecution(success.id)
  check('execution ledger records due task', Boolean(successExec?.publishJobId), successExec?.id || '')
  await forceJobDue(successExec.publishJobId)
  await api('/api/schedule/run-due', { method: 'POST' })
  await delay(500)
  const successFinal = await prisma.automationTaskExecution.findUnique({ where: { id: successExec.id } })
  const successJob = await prisma.publishJob.findUnique({ where: { id: successExec.publishJobId }, include: { items: true } })
  const successHistory = await prisma.publishingHistory.findMany({ where: { jobItem: { jobId: successJob.id } } })
  check('automation publishes through existing PublishJob flow', successJob.status === 'Published' && successFinal.status === 'published', `${successJob.status}/${successFinal.status}`)
  check('automation publish has real post ID', Boolean(successJob.items[0].platformPostId), successJob.items[0].platformPostId || '')
  check('automation publish records genuine history with automation source', successHistory.length === 1 && successHistory[0].status === 'published' && successHistory[0].source === 'automation' && Boolean(successHistory[0].postId), JSON.stringify(successHistory.map((h) => ({ source: h.source, status: h.status, postId: h.postId }))))
  check('successful task completes', (await prisma.automationTask.findUnique({ where: { id: success.id } })).status === 'completed')

  const executionsBefore = await prisma.automationTaskExecution.count({ where: { taskId: success.id } })
  const historyBefore = successHistory.length
  await api('/api/automation/run-due', { method: 'POST' })
  await api('/api/schedule/run-due', { method: 'POST' })
  check('second automation tick does not create duplicate execution', await prisma.automationTaskExecution.count({ where: { taskId: success.id } }) === executionsBefore)
  check('second scheduler tick does not duplicate publish history', await prisma.publishingHistory.count({ where: { jobItem: { jobId: successJob.id } } }) === historyBefore)

  // Failure with retry/backoff on the mock failure Page.
  const failing = await createTask({
    ...base,
    name: 'QA retry failure',
    pageIds: [seeded.failPage.id],
    caption: `phase7 failure ${Date.now()}`,
    retryCount: 1,
    retryDelayMinutes: 1
  })
  await makeDue(failing.id)
  await api('/api/automation/run-due', { method: 'POST' })
  const failExec = await latestExecution(failing.id)
  await forceJobDue(failExec.publishJobId)
  await api('/api/schedule/run-due', { method: 'POST' })
  await delay(500)
  const failedJob = await prisma.publishJob.findUnique({ where: { id: failExec.publishJobId }, include: { items: true } })
  const failedTask = await prisma.automationTask.findUnique({ where: { id: failing.id } })
  const failedHistory = await prisma.publishingHistory.findMany({ where: { jobItem: { jobId: failExec.publishJobId } } })
  check('failed Page is not reported as published', failedJob.status === 'Failed' && failedJob.items[0].status === 'Failed', `${failedJob.status}/${failedJob.items[0].status}`)
  check('failed execution has typed error', Boolean((await prisma.automationTaskExecution.findUnique({ where: { id: failExec.id } })).error))
  check('failure schedules retry with backoff', failedTask.status === 'active' && Boolean(failedTask.nextRunAt && failedTask.nextRunAt.getTime() > Date.now()), String(failedTask.nextRunAt))
  check('failed history records no fake post ID', failedHistory.length === 1 && failedHistory[0].status === 'failed' && !failedHistory[0].postId, JSON.stringify(failedHistory.map((h) => ({ status: h.status, postId: h.postId }))))

  // Approval workflow: no publish call before explicit approval.
  const approval = await createTask({ ...base, name: 'QA approval publish', caption: `phase7 approval ${Date.now()}`, requiresApproval: true })
  const rejected = await createTask({ ...base, name: 'QA approval reject', caption: `phase7 reject ${Date.now()}`, requiresApproval: true })
  await makeDue(approval.id)
  await makeDue(rejected.id)
  const stateBeforeApproval = await mockState()
  const photosBefore = Array.isArray(stateBeforeApproval.photos) ? stateBeforeApproval.photos.length : 0
  await api('/api/automation/run-due', { method: 'POST' })
  const approvalExec = await latestExecution(approval.id)
  const rejectedExec = await latestExecution(rejected.id)
  check('approval task waits before publishing', approvalExec.status === 'pending_approval' && (await prisma.automationTask.findUnique({ where: { id: approval.id } })).status === 'pending_approval', approvalExec.status)
  check('approval task prepares a Draft PublishJob', (await prisma.publishJob.findUnique({ where: { id: approvalExec.publishJobId } })).status === 'Draft')
  await delay(700)
  const stateAfterPrep = await mockState()
  const photosAfterPrep = Array.isArray(stateAfterPrep.photos) ? stateAfterPrep.photos.length : 0
  check('no Meta publish occurs before approval', photosAfterPrep === photosBefore, `${photosBefore} -> ${photosAfterPrep}`)

  await api(`/api/automation/tasks/${rejected.id}/reject`, { method: 'POST', body: JSON.stringify({ executionId: rejectedExec.id, reason: 'QA rejection' }) })
  check('reject records reason and cancels prepared job', (await prisma.automationTaskExecution.findUnique({ where: { id: rejectedExec.id } })).status === 'rejected' && (await prisma.publishJob.findUnique({ where: { id: rejectedExec.publishJobId } })).status === 'Cancelled')
  const stateAfterReject = await mockState()
  check('rejected approval publishes nothing', (Array.isArray(stateAfterReject.photos) ? stateAfterReject.photos.length : 0) === photosBefore)

  await api(`/api/automation/tasks/${approval.id}/approve`, { method: 'POST', body: JSON.stringify({ executionId: approvalExec.id, note: 'QA approval' }) })
  await forceJobDue(approvalExec.publishJobId)
  await api('/api/schedule/run-due', { method: 'POST' })
  await delay(500)
  const approvedJob = await prisma.publishJob.findUnique({ where: { id: approvalExec.publishJobId }, include: { items: true } })
  check('approved execution publishes through scheduler', approvedJob.status === 'Published' && Boolean(approvedJob.items[0].platformPostId), approvedJob.status)

  // Notifications and dedupe.
  const approvalNotifications = await prisma.automationNotification.count({ where: { dedupeKey: `approval_required:${approvalExec.id}` } })
  check('approval notification is deduplicated', approvalNotifications === 1, `count=${approvalNotifications}`)
  const successNotifications = await prisma.automationNotification.count({ where: { dedupeKey: `publish_succeeded:${successExec.id}` } })
  check('success notification is deduplicated', successNotifications === 1, `count=${successNotifications}`)
  const notificationList = await api('/api/automation/notifications')
  check('notification inbox returns unread count', notificationList.unread > 0 && notificationList.items.length > 0, `unread=${notificationList.unread}`)
  await api(`/api/automation/notifications/${notificationList.items[0].id}/read`, { method: 'POST' })
  check('notification can be marked read', (await prisma.automationNotification.findUnique({ where: { id: notificationList.items[0].id } })).status === 'read')

  // Execution history filters.
  const byTask = await api(`/api/automation/executions?taskId=${encodeURIComponent(success.id)}`)
  const byStatus = await api('/api/automation/executions?status=published')
  const earliest = await prisma.automationTaskExecution.findFirst({ orderBy: { scheduledFor: 'asc' }, select: { scheduledFor: true } })
  const fromIso = new Date(earliest.scheduledFor.getTime() - 60_000).toISOString()
  const byFrom = await api(`/api/automation/executions?from=${encodeURIComponent(fromIso)}`)
  check('execution history filters by task', byTask.length >= 1 && byTask.every((e) => e.taskId === success.id), `count=${byTask.length}`)
  check('execution history filters by status', byStatus.length >= 2 && byStatus.every((e) => e.status === 'published'), `count=${byStatus.length}`)
  check('execution history filters by date', byFrom.length >= 1 && byFrom.every((e) => new Date(e.scheduledFor).getTime() >= new Date(fromIso).getTime()), `count=${byFrom.length}`)

  // Story tasks never fake a publish.
  const story = await createTask({ ...base, name: 'QA story manual', contentType: 'story', mediaIds: [seeded.image.id], caption: `phase7 story ${Date.now()}` })
  await makeDue(story.id)
  const mockBeforeStory = await mockState()
  const storyPhotosBefore = Array.isArray(mockBeforeStory.photos) ? mockBeforeStory.photos.length : 0
  await api('/api/automation/run-due', { method: 'POST' })
  await delay(400)
  const storyExec = await latestExecution(story.id)
  const mockAfterStory = await mockState()
  check('Story task requires manual action and creates no publish job', storyExec.status === 'requires_manual_action' && !storyExec.publishJobId, storyExec.status)
  check('Story task makes no fake publish call', (Array.isArray(mockAfterStory.photos) ? mockAfterStory.photos.length : 0) === storyPhotosBefore)

  // Stop All control at task level (stop).
  await api(`/api/automation/tasks/${failing.id}/stop`, { method: 'POST' })
  check('stop cancels task and pending executions', (await prisma.automationTask.findUnique({ where: { id: failing.id } })).status === 'stopped')

  // Graceful stop, stale lock injection, restart recovery.
  await stopChild(app, 'app')
  app = null
  await delay(1200)
  const restartTask = await prisma.automationTask.upsert({
    where: { id: 'phase7-restart-task' },
    create: {
      id: 'phase7-restart-task',
      name: 'QA restart recovery',
      taskType: 'publish_picture',
      contentType: 'picture',
      accountId: seeded.account.id,
      targetPageId: seeded.page.id,
      status: 'active',
      enabled: true,
      scheduleType: 'one_time',
      timezone: 'Asia/Phnom_Penh',
      scheduledAt: new Date(Date.now() - 10 * 60_000),
      nextRunAt: new Date(Date.now() - 10 * 60_000),
      mediaSelection: 'manual',
      mediaIds: JSON.stringify([seeded.image.id]),
      lockedAt: new Date(Date.now() - 30 * 60_000)
    },
    update: {}
  })
  const execCountBeforeRestart = await prisma.automationTaskExecution.count({ where: { taskId: restartTask.id } })
  check('stale locked task exists before restart', Boolean(restartTask.lockedAt))

  app = start('app-restart', 'npm', ['run', 'dev'], appEnv(DATABASE_URL))
  await waitFor(`${API}/api/health`, 120_000)
  await delay(4000)
  const recovered = await prisma.automationTask.findUnique({ where: { id: restartTask.id } })
  check('restart clears stale task lock', !recovered.lockedAt, `locked=${String(recovered.lockedAt)}`)
  check('restart returns task to retryable state', recovered.status === 'active' && Boolean(recovered.nextRunAt && recovered.nextRunAt.getTime() > Date.now()), `${recovered.status}/${String(recovered.nextRunAt)}`)
  check('restart does not create a fake execution', await prisma.automationTaskExecution.count({ where: { taskId: restartTask.id } }) === execCountBeforeRestart)

  const rawPages = await prisma.$queryRaw`SELECT pageId FROM FacebookPage LIMIT 3`
  check('isolated QA DB is used (no real Meta Pages)', rawPages.every((p) => String(p.pageId).startsWith('mock_')), JSON.stringify(rawPages))
  summarize(results)
} catch (err) {
  check('Phase 7 backend QA run', false, err?.stack || err?.message || String(err))
  summarize(results)
} finally {
  try { await prisma?.$disconnect() } catch {}
  await stopChild(app, 'app')
  await stopChild(mock, 'mock')
}
