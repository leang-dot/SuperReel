import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";

const BASE = process.env.SUPERREEL_API || "http://127.0.0.1:4310";
const prisma = new PrismaClient();
const results = [];
const tmp = path.join(process.cwd(), "artifacts", "phase6-qa");
const created = { jobIds: [], mediaIds: [], folderId: null };

function check(name, ok, detail = "") { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` :: ${detail}` : ""}`); }
async function api(endpoint, init) {
  const res = await fetch(`${BASE}${endpoint}`, { headers: { "Content-Type": "application/json", ...(init?.headers || {}) }, ...init });
  const body = await res.json().catch(() => ({ ok: false, error: "Invalid JSON" }));
  if (!res.ok || !body.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body.data ?? body;
}
async function apiRaw(endpoint, init) {
  const res = await fetch(`${BASE}${endpoint}`, { headers: { "Content-Type": "application/json", ...(init?.headers || {}) }, ...init });
  const body = await res.json().catch(() => ({}));
  return { res, body };
}

try {
  await fs.mkdir(tmp, { recursive: true });
  const state = await api("/api/schedule/state");
  check("Scheduler state endpoint available", typeof state.running === "boolean", JSON.stringify(state));
  check("Scheduler default timezone is Asia/Phnom_Penh", state.defaultTimezone === "Asia/Phnom_Penh", state.defaultTimezone);

  let account = await prisma.facebookAccount.findFirst({ where: { connectionStatus: "connected" }, include: { pages: true }, orderBy: { createdAt: "desc" } });
  if (!account) {
    const created = await api('/api/accounts', { method: 'POST', body: JSON.stringify({ accountName: `Phase6 QA ${Date.now()}` }) });
    const login = await api(`/api/auth/meta/login?accountId=${encodeURIComponent(created.id)}`);
    await fetch(`${BASE}/api/auth/meta/callback?code=mock_code&state=${encodeURIComponent(login.state)}`, { redirect: 'manual' });
    account = await prisma.facebookAccount.findFirst({ where: { id: created.id }, include: { pages: true } });
  }
  if (!account) throw new Error("No connected account available for Phase 6 QA.");
  let pages = await prisma.facebookPage.findMany({ where: { accountId: account.id }, orderBy: { createdAt: "asc" } });
  if (pages.length < 2) {
    await api(`/api/accounts/${account.id}/sync`, { method: 'POST' });
    pages = await prisma.facebookPage.findMany({ where: { accountId: account.id }, orderBy: { createdAt: "asc" } });
  }
  if (pages.length < 2) throw new Error("Need at least 2 pages for Phase 6 QA.");
  const pageA = pages.find((p) => p.pageId !== "mock_page_fail") || pages[0];
  const failPage = pages.find((p) => p.pageId === "mock_page_fail") || pages[1];

  const folder = await api("/api/media/folders", { method: "POST", body: JSON.stringify({ folderName: `Phase 6 QA ${Date.now()}` }) });
  created.folderId = folder.id;
  const imgPath = path.join(tmp, "p6.png"); const vidPath = path.join(tmp, "p6.mp4");
  const nonce = String(Date.now()) + Math.random().toString(16).slice(2);
  await fs.writeFile(imgPath, Buffer.concat([Buffer.from("89504E470D0A1A0A0000000D49484452", "hex"), Buffer.from(nonce)]));
  await fs.writeFile(vidPath, Buffer.concat([Buffer.from("fake-mp4-for-phase6-"), Buffer.from(nonce)]));
  const imported = await api("/api/media/import", { method: "POST", body: JSON.stringify({ filePaths: [imgPath, vidPath], folderId: folder.id }) });
  const image = (imported.files || []).find((f) => f.mediaType === "image");
  const video = (imported.files || []).find((f) => f.mediaType === "video");
  created.mediaIds.push(...(imported.files || []).map((f) => f.id));
  check("Phase 6 media imported", !!image && !!video, `image=${!!image} video=${!!video}`);

  // Timezone handling: naive datetime interpreted as Asia/Phnom_Penh
  const naiveLocal = "2030-01-02T09:30";
  const tzJob = await api("/api/schedule", { method: "POST", body: JSON.stringify({ accountId: account.id, pageIds: [pageA.id], contentType: "picture", mediaIds: [image.id], caption: `P6 TZ ${nonce}`, scheduledAt: naiveLocal, timezone: "Asia/Phnom_Penh", mode: "schedule" }) });
  created.jobIds.push(tzJob.id);
  const tzStored = new Date(tzJob.scheduledAt);
  // Asia/Phnom_Penh is +07:00, so 09:30 local == 02:30 UTC
  check("Timezone Asia/Phnom_Penh stored on job", tzJob.timezone === "Asia/Phnom_Penh", tzJob.timezone);
  check("Naive datetime interpreted in Asia/Phnom_Penh", tzStored.toISOString() === "2030-01-02T02:30:00.000Z", tzStored.toISOString());

  // Edit/reschedule
  const edited = await api(`/api/schedule/${tzJob.id}`, { method: "PATCH", body: JSON.stringify({ caption: `P6 TZ EDITED ${nonce}`, scheduledAt: "2030-01-02T10:00", timezone: "Asia/Phnom_Penh", pageIds: [pageA.id], mediaIds: [image.id], accountId: account.id, contentType: "picture" }) });
  check("Scheduled post can be edited/rescheduled", edited.caption.includes("EDITED") && new Date(edited.scheduledAt).toISOString() === "2030-01-02T03:00:00.000Z", `${edited.caption} ${edited.scheduledAt}`);
  check("Edited job remains Scheduled", edited.status === "Scheduled", edited.status);

  // Duplicate prevention
  const dup = await apiRaw("/api/schedule", { method: "POST", body: JSON.stringify({ accountId: account.id, pageIds: [pageA.id], contentType: "picture", mediaIds: [image.id], caption: `P6 TZ EDITED ${nonce}`, scheduledAt: "2030-01-02T10:00", timezone: "Asia/Phnom_Penh", mode: "schedule" }) });
  check("Duplicate scheduled job is blocked", dup.res.status >= 400 && /duplicate/i.test(dup.body?.error || ""), dup.body?.error);

  // Draft save
  const draft = await api("/api/schedule", { method: "POST", body: JSON.stringify({ accountId: account.id, pageIds: [pageA.id], contentType: "picture", mediaIds: [image.id], caption: `P6 DRAFT ${nonce}`, mode: "draft" }) });
  created.jobIds.push(draft.id);
  check("Draft can be saved without scheduled time", draft.status === "Draft" && !draft.scheduledAt, `status=${draft.status} scheduledAt=${draft.scheduledAt}`);

  // Cancel
  const cancelJob = await api("/api/schedule", { method: "POST", body: JSON.stringify({ accountId: account.id, pageIds: [pageA.id], contentType: "picture", mediaIds: [image.id], caption: `P6 CANCEL ${nonce}`, scheduledAt: "2030-06-01T10:00", timezone: "Asia/Phnom_Penh", mode: "schedule" }) });
  created.jobIds.push(cancelJob.id);
  const cancelled = await api(`/api/schedule/${cancelJob.id}/cancel`, { method: "POST" });
  check("Scheduled post can be cancelled", cancelled.status === "Cancelled", cancelled.status);
  check("Cancelled job items are cancelled", (cancelled.items || []).every((i) => i.status === "Cancelled"), (cancelled.items || []).map((i)=>i.status).join(','));

  // Due execution (real mock publish) - make due by updating DB
  const dueJob = await api("/api/schedule", { method: "POST", body: JSON.stringify({ accountId: account.id, pageIds: [pageA.id], contentType: "picture", mediaIds: [image.id], caption: `P6 DUE ${nonce}`, scheduledAt: "2030-07-01T10:00", timezone: "Asia/Phnom_Penh", mode: "schedule" }) });
  created.jobIds.push(dueJob.id);
  await prisma.publishJob.update({ where: { id: dueJob.id }, data: { scheduledAt: new Date(Date.now() - 60_000) } });
  await prisma.scheduledPost.updateMany({ where: { pageId: pageA.id, caption: `P6 DUE ${nonce}` }, data: { scheduledAt: new Date(Date.now() - 60_000), status: "pending" } });
  const tick = await api("/api/schedule/run-due", { method: "POST" });
  const dueAfter = await api(`/api/publishing/jobs/${dueJob.id}`);
  check("Due scheduled job is picked up by scheduler tick", (tick.processed || 0) >= 1 || dueAfter.status !== "Scheduled", `processed=${tick.processed} status=${dueAfter.status}`);
  check("Due scheduled job publishes via mock Meta", dueAfter.status === "Published", `status=${dueAfter.status} err=${dueAfter.lastError || ''}`);
  check("Scheduled publish records per-page result", (dueAfter.items || []).every((i) => i.status === "Published" && i.platformPostId), (dueAfter.items||[]).map((i)=>`${i.status}:${i.platformPostId||''}`).join('|'));
  const dueHistory = await prisma.publishingHistory.findMany({ where: { jobItemId: { in: (dueAfter.items||[]).map((i)=>i.id) } } });
  check("Scheduled publish creates history records", dueHistory.length === (dueAfter.items||[]).length && dueHistory.every((h)=>h.source === 'scheduled'), `count=${dueHistory.length} sources=${dueHistory.map(h=>h.source).join(',')}`);

  // Publishing failure handling for scheduled job (fail page)
  const failJob = await api("/api/schedule", { method: "POST", body: JSON.stringify({ accountId: account.id, pageIds: [failPage.id], contentType: "picture", mediaIds: [image.id], caption: `P6 FAIL ${nonce}`, scheduledAt: "2030-07-02T10:00", timezone: "Asia/Phnom_Penh", mode: "schedule" }) });
  created.jobIds.push(failJob.id);
  await prisma.publishJob.update({ where: { id: failJob.id }, data: { scheduledAt: new Date(Date.now() - 60_000) } });
  await prisma.scheduledPost.updateMany({ where: { pageId: failPage.id, caption: `P6 FAIL ${nonce}` }, data: { scheduledAt: new Date(Date.now() - 60_000), status: "pending" } });
  await api("/api/schedule/run-due", { method: "POST" });
  const failAfter = await api(`/api/publishing/jobs/${failJob.id}`);
  check("Scheduled publishing failure is recorded honestly", failAfter.status === "Failed", `status=${failAfter.status}`);
  check("Failed scheduled job stores error", !!failAfter.lastError || (failAfter.items||[]).some((i)=>i.errorMessage), failAfter.lastError || failAfter.items?.[0]?.errorMessage);

  // Restart recovery
  const recJob = await api("/api/schedule", { method: "POST", body: JSON.stringify({ accountId: account.id, pageIds: [pageA.id], contentType: "picture", mediaIds: [image.id], caption: `P6 RECOVER ${nonce}`, scheduledAt: "2030-08-01T10:00", timezone: "Asia/Phnom_Penh", mode: "schedule" }) });
  created.jobIds.push(recJob.id);
  await prisma.publishJob.update({ where: { id: recJob.id }, data: { status: "Uploading", lockedAt: new Date(Date.now() - 60*60*1000), scheduledAt: new Date(Date.now() - 60_000) } });
  await prisma.publishJobItem.updateMany({ where: { jobId: recJob.id }, data: { status: "Uploading" } });
  const recovered = await api("/api/schedule/recover", { method: "POST" });
  const recAfter = await api(`/api/publishing/jobs/${recJob.id}`);
  check("Restart recovery endpoint reports recovered job", (recovered.recovered || 0) >= 1, JSON.stringify(recovered));
  check("Interrupted scheduled job recovered to Scheduled", recAfter.status === "Scheduled", `status=${recAfter.status} err=${recAfter.lastSchedulerError||''}`);
  check("Recovered job has no fake published result", !(recAfter.items||[]).some((i)=>i.status === "Published"), (recAfter.items||[]).map((i)=>i.status).join(','));

  // Calendar/list endpoint returns jobs
  const listed = await api("/api/schedule?status=Scheduled&contentType=picture");
  check("Schedule list endpoint returns scheduled jobs", Array.isArray(listed) && listed.some((j)=>j.id === recAfter.id), `count=${Array.isArray(listed)?listed.length:'na'}`);

  // Story schedule remains manual
  const story = await api("/api/schedule", { method: "POST", body: JSON.stringify({ accountId: account.id, pageIds: [pageA.id], contentType: "story", mediaIds: [image.id], caption: `P6 STORY ${nonce}`, scheduledAt: "2030-09-01T10:00", timezone: "Asia/Phnom_Penh", mode: "schedule" }) });
  created.jobIds.push(story.id);
  check("Story schedule is manual/reminder only", story.status === "Requires Manual Action" && (story.items||[]).every((i)=>i.status === "Requires Manual Action"), `status=${story.status}`);

  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  console.log(`RESULT ${pass}/${results.length} passed, ${fail} failed`);
  if (fail) process.exit(1);
} finally {
  await prisma.$disconnect().catch(() => {});
}
