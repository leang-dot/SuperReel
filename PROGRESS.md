# SuperReel progress

## Authorized-use boundary

Manage only Facebook accounts and Pages you own or are explicitly authorized to administer. Never fake publishing, engagement, logins, or Meta API results. Real Meta OAuth/Graph behavior is still unverified because no real Meta app credentials, approved permissions, or authorized test Pages are available.

## Phase 6 completed (2026-12-21)

Phase 6 Scheduler was implemented and verified before Phase 7 began. Phase 5 Reels/Picture/Story publishing was already implemented and passing; the latest continuation did not redo Phase 5.

### Phase 6 implementation preserved

- `prisma/schema.prisma`: `PublishJob` schedule fields/status (`Scheduled`, `timezone`, `lockedAt`, `scheduleAttemptCount`, `lastSchedulerError`, `scheduledBy`, indexes) and `PublishingHistory.jobItemId`.
- `prisma/migrations/20261219104452_phase6_scheduler/migration.sql`: Phase 6 migration.
- `src/main/services/schedulerService.ts`: due-job claiming/locking, stale-lock recovery, rate-limit reschedule, duplicate prevention, restart recovery, and execution through `publishService`.
- `src/main/services/publishService.ts`: scheduled execution, dedupe, per-Page results, history recording, and no fake Story publication.
- `src/main/server.ts`: scheduler startup recovery/shutdown wiring.
- `src/main/routes/index.ts`: schedule, run-due, recover, publish job, browser, and history routes.
- `src/renderer/src/pages/SchedulerPage.tsx`: calendar/list views, create/edit/cancel schedule UI.
- `src/main/services/browserService.ts`: same-profile relaunch/reattach, stale-context retry, headless fallback, explicit close handling, and active-tab persistence.

### Latest Phase 6 fixes

- `src/main/routes/index.ts`: `/api/schedule` now always serves scheduler-backed `PublishJob` records, so UI IDs match edit/cancel endpoints. Legacy `ScheduledPost` rows remain in SQLite for compatibility but are not edited as scheduler jobs. Removed the unused `listScheduledPosts` import from this route.
- `src/renderer/src/pages/DashboardPage.tsx`: added **Open calendar** shortcut and **Scheduled failed** stat card.
- `scripts/qa-ui-phase6.mjs`: fixed the strict-mode `Scheduler` link locator with `exact: true`; assertions were not weakened.
- `scripts/qa-phase6-restart.mjs`: added controlled process-restart E2E with graceful stop/restart, SQLite persistence, stale-lock recovery, no duplicate publishing, and no fake publish.
- `package.json`: added `npm run qa:phase6:restart`.
- `scripts/_qa-seed-ui.mjs`: added mock OAuth/media seed helper for isolated QA databases.

### Final Phase 6 verification

All checks used mock Meta at `http://127.0.0.1:4399` and isolated databases under `artifacts/qa-runtime/`, never the real `prisma/dev.db`.

| Test | Result |
|---|---:|
| `npm run qa:phase1` | 14/14 PASS |
| `npm run qa:phase2` | 19/19 PASS |
| `npm run qa:phase3` | 28/28 PASS |
| `npm run qa:phase4` | 21/21 PASS |
| `npm run qa:phase5` | 22/22 PASS |
| `npm run qa:phase6` | 22/22 PASS |
| `npm run qa:ui` | 13/13 PASS |
| `npm run qa:ui:browser` | 13/13 PASS |
| `npm run qa:ui:media` | 14/14 PASS |
| `npm run qa:ui:phase5` | 12/12 PASS |
| `npm run qa:ui:phase6` | 7/7 PASS |
| `npm run qa:phase6:restart` | 24/24 PASS |
| `npm run typecheck` | PASS |
| `npm run build` | PASS |
| `npx prisma migrate status` | 5 migrations found; schema up to date |

`prisma/dev.db` was preserved: 425,984 bytes, last write time 2026-12-19 18:13:50. The project is not a Git repository, so changes are in the working folder.

### Remaining external limitations

- Real Facebook/Meta OAuth and Graph publishing are not verified. Actual app credentials, redirect/app configuration, approved permissions, and authorized test Pages are unavailable.
- Official Page Story publishing is not available through the Graph/Page endpoints used here; the app records a manual workflow and never fakes success.
- Windows installer packaging remains unverified (`build/icon.ico` still required).

## Phase 7 starting point (Automation & Task Management)

Phase 7 begins from the preserved Phase 6 code. An old minimal `AutomationTask` model exists but has no full management UI/engine. Phase 7 must reuse the existing scheduler/publish/services rather than create a competing scheduler, use isolated QA DBs with mock Meta, and preserve `prisma/dev.db`.

### Phase 7 requirements

- Automation dashboard with statuses, next/last execution, history, search/filter, details, and all lifecycle actions.
- Task builder with account, multiple Pages, media folder/selection, content type, one-time/recurring schedules, retry settings, approval option, and enable/disable.
- Database-backed automation engine integrated with Phase 6 scheduling/publishing: due execution, dedupe, same-task locking, restart recovery, graceful shutdown, retry/backoff, history, and typed error handling.
- Approval workflow with approve/reject and recorded reasons.
- Execution history with date/task/Page/status filters and genuine Meta publishing references only.
- Deduplicated in-app notifications for started/succeeded/failed/approval required/paused/retry scheduled/stopped.
- New `scripts/qa-phase7.mjs` and `scripts/qa-ui-phase7.mjs`, plus npm scripts.
- Full regression: Phase 1–6 backend QA, existing UI QA, Phase 6 restart E2E, Phase 7 backend QA, Phase 7 UI QA, typecheck, build, migration status.

## Phase 7 completed (2026-12-21)

Phase 7 Automation & Task Management was implemented on top of the preserved Phase 6 code. No existing phase was rebuilt, no separate scheduler was added, and `prisma/dev.db` was never reset or deleted.

### Phase 7 implementation

- `prisma/schema.prisma`: extended `AutomationTask` with content type, account/Pages, media selection, one-time/recurring schedules, retry/approval config, execution counters, locks, and result/error fields; added `AutomationTaskPage`, `AutomationTaskExecution`, and `AutomationNotification` with indexes.
- `prisma/migrations/20261221091814_phase7_automation/migration.sql`: preserves legacy task rows, supplies a default name, normalizes legacy statuses, and creates the Phase 7 tables/indexes.
- `src/main/services/automationService.ts`: DB-backed task CRUD, validation, account/Page/media checks, lifecycle transitions, approval/reject, execution filters, and config resolution.
- `src/main/services/automationEngineService.ts`: stale-lock recovery, due-task claim/lock, dedupe keys, bounded retry/backoff, approval preparation, notifications, and scheduler-finalized results. Story tasks are recorded as `requires_manual_action` with no publish job.
- `src/main/services/notificationService.ts`: deduplicated in-app notifications with read/unread/delete helpers.
- `src/main/services/schedulerService.ts`: `runAutomationTick()` runs inside the existing scheduler tick; automation PublishJobs are detected by execution linkage and finalized by the existing publish path. Added explicit startup recovery and graceful tick shutdown.
- `src/main/services/publishService.ts`: `PublishingHistory.source` now distinguishes `manual`, `scheduled`, and `automation` while keeping real Post IDs only.
- `src/main/routes/index.ts`: `/api/automation/*` task, lifecycle, approval, execution, notification, state, and run-due routes; legacy `/api/tasks` remains compatible.
- `src/main/server.ts`: startup recovery metadata and graceful scheduler/automation shutdown.
- `src/renderer/src/lib/api.ts`: renderer client for all Phase 7 endpoints.
- `src/renderer/src/pages/AutomationPage.tsx`: dashboard, task builder/editor, lifecycle actions, approval controls, execution history filters, and notification inbox.
- `src/renderer/src/components/layout/Topbar.tsx`: notification bell opens the Automation notification section.
- `scripts/qa-phase7.mjs`, `scripts/qa-ui-phase7.mjs`, `scripts/_qa-phase7-harness.mjs`, `scripts/qa-regression-legacy.mjs`: isolated DB + mock Meta QA harnesses; npm scripts `qa:phase7` and `qa:ui:phase7` added.

### Final verification

All QA used mock Meta at `http://127.0.0.1:4399`, the local API at `http://127.0.0.1:4310`, the renderer at `http://localhost:5173/#/`, and isolated databases under `artifacts/qa-runtime/`.

| Test | Result |
|---|---:|
| `npm run typecheck` | PASS |
| `npm run build` | PASS |
| `npx prisma migrate deploy` (fresh isolated DB) | PASS |
| `npx prisma migrate status` (isolated Phase 7 DB) | 6 migrations found; schema up to date |
| `npm run qa:phase1` | 14/14 PASS |
| `npm run qa:phase2` | 19/19 PASS |
| `npm run qa:phase3` | 28/28 PASS |
| `npm run qa:phase4` | 21/21 PASS |
| `npm run qa:phase5` | 22/22 PASS |
| `npm run qa:phase6` | 22/22 PASS |
| `npm run qa:ui` | 13/13 PASS |
| `npm run qa:ui:browser` | 13/13 PASS |
| `npm run qa:ui:media` | 14/14 PASS |
| `npm run qa:ui:phase5` | 12/12 PASS |
| `npm run qa:ui:phase6` | 7/7 PASS |
| `npm run qa:phase6:restart` | 24/24 PASS |
| `npm run qa:phase7` | 46/46 PASS |
| `npm run qa:ui:phase7` | 20/20 PASS |

`prisma/dev.db` remained preserved at 425,984 bytes with last write time 2026-12-19 18:13:50.

### Phase 7 safety results

- Due automation publishes only through the Phase 6 `PublishJob` scheduler and real `publishService`; no frontend timer or duplicate publishing path exists.
- Approval prepares a Draft job and performs no Meta publish call until explicit approval; rejection cancels the prepared job and records the reason.
- Failed publishing records honest failure history with no fake Post ID; retries are bounded by the task retry limit and use backoff.
- Duplicate ticks and restart recovery do not duplicate executions, publish jobs, or history rows.
- Story automation cannot fake a publish; it is recorded for manual Browser Manager completion.

### Remaining external limitations

- Real Meta OAuth/Graph publishing remains unverified: no real `META_APP_ID`, `META_APP_SECRET`, configured redirect/app review, approved permissions, or authorized real test Pages were available.
- Official Facebook Page Story publishing remains unsupported through the current Graph/Page endpoints; the manual workflow is the only supported Story path.
- Windows installer packaging remains unverified (`build/icon.ico` still required).
- Phases 8–9 (analytics/export or any later scope) were not started.

## Phase 8 completed (Analytics & Reporting)

Phase 8 was implemented on top of the preserved Phase 1?7 codebase. No Phase 1?7 feature was rebuilt or removed, Phase 6 remains the only real publishing/scheduler path, and Phase 9 was not started. `prisma/dev.db` was preserved (never reset/deleted/overwritten/migrated by QA); all QA used isolated SQLite databases under `artifacts/qa-runtime/` and the local mock Meta server only.

### Phase 8 implementation

- **Prisma/migration (additive only):** `prisma/migrations/20261222120000_phase8_analytics/migration.sql` adds `PageInsightSnapshot` and `AnalyticsSyncState`. `prisma/schema.prisma` adds the two models (relations to `FacebookAccount`/`FacebookPage` for snapshots, unique/indexed scope/range keys for sync state) to store official Meta Insights snapshots and last-sync/error state. No existing Phase 1?7 model/table was removed.
- **Analytics backend service:** `src/main/services/analyticsService.ts`.
  - Default timezone `Asia/Phnom_Penh` for all report ranges. Supported ranges: `today`, `last_7d`, `last_30d`, `last_90d`, `this_month`, `previous_month`, `custom` (validated `from`/`to`).
  - Local analytics are aggregated from real SQLite/Prisma records only: `PublishingHistory`, `PublishJob`/items, `AutomationTaskExecution`, and notification counts. Metrics include totals, published/failed/manual/cancelled/scheduled counts, success rate (`null` when no published+failed denominator), by-day series, by-content-type breakdown, account performance, Page performance, content-performance rows, and automation task/run outcomes.
  - Official Meta Graph Insights sync uses only authorized account/Page tokens via `src/main/services/metaService.ts` helpers (`metaGetWithToken`, `getPageAccessToken`) and Graph API calls. Supported page-level metrics requested: `page_impressions`, `page_impressions_unique`, `page_post_engagements`, `page_follows`, `page_daily_follows_unique`, `page_video_views` (day period, selected range). Snapshots store value/status/note/sync time per page+metric+range.
  - Data integrity: local app data, official Meta Insights, and unavailable data are separated. A real zero is stored/displayed as zero only when the source reports zero; missing permission, expired token, unsupported metric, rate limit, API error, or not-yet-synced data is stored/displayed as unavailable/null with explicit status/note (never fabricated as zero, never claimed as synced).
  - Exports: CSV (multi-section report with metadata/filters, local day/type/account/page/automation/content sections, Meta insights section, notes) and JSON. Export includes report metadata and unavailable indicators; no tokens/credentials are included.
- **Meta service:** `src/main/services/metaService.ts` extended with `metaGetWithToken` and `getPageAccessToken` for official Graph reads using stored/decrypted tokens only.
- **API endpoints:** `src/main/routes/index.ts` adds `GET /api/analytics/overview`, `POST /api/analytics/sync`, and `GET /api/analytics/export` (`format=csv|json`). Filters: range/from/to/accountId/pageId/contentType/taskId/q/sort/tz. Responses expose status/metadata only; no access tokens or secrets.
- **Renderer/UI:** `src/renderer/src/lib/api.ts` adds analytics overview/sync/export client methods. `src/renderer/src/pages/AnalyticsPage.tsx` adds the Analytics page with overview cards, Recharts publishing-outcome and content-type charts, account/Page/content/automation tables, Meta Page Insights cards (per-metric value/status/note/last synced), filters (date range, account, Page, content type, task, search, sort), manual ?Sync Meta insights? action, last-synced/status display, CSV/JSON export, and safe print-report PDF workflow (browser print/save-as-PDF window; no new dependency). `src/renderer/src/App.tsx` and `src/renderer/src/components/layout/Sidebar.tsx` wire the Analytics route/nav.
- **Mock/QA support:** `scripts/mock-meta.mjs` extended with deterministic `/:pageId/insights` responses and explicit permission_denied/unsupported/rate_limit/expired-token cases for QA only (not real Meta data). Added `scripts/qa-phase8.mjs`, `scripts/qa-ui-phase8.mjs`, and npm scripts `qa:phase8` / `qa:ui:phase8`. Small QA consistency fixes only: `scripts/qa-phase6-restart.mjs` uses `MOCK_META_PORT`; `scripts/qa-ui-phase6.mjs` hardened scheduler-page selection waits; `scripts/qa-phase7.mjs` guards missing seed data; analytics sync treats `all` filters as unscoped.

### Final Phase 8 verification

All checks used mock Meta at `http://127.0.0.1:4399`, local API `http://127.0.0.1:4310`, renderer `http://localhost:5173/#/`, and isolated databases under `artifacts/qa-runtime/`. No real Facebook account was used. `prisma/dev.db` was not reset, deleted, overwritten, or migrated.

| Test | Result |
|---|---:|
| `npm run typecheck` | PASS |
| `npm run build` | PASS |
| `npx prisma migrate deploy` (fresh isolated DB `artifacts/qa-runtime/migrate-status.db`) | PASS (`20261222120000_phase8_analytics` applied) |
| `npx prisma migrate status` (isolated DB) | 7 migrations found; schema up to date |
| `npm run qa:phase1` | 14/14 PASS |
| `npm run qa:phase2` | 19/19 PASS |
| `npm run qa:phase3` | 28/28 PASS |
| `npm run qa:phase4` | 21/21 PASS |
| `npm run qa:phase5` | 22/22 PASS |
| `npm run qa:phase6` | 22/22 PASS |
| `npm run qa:phase6:restart` | 24/24 PASS |
| `npm run qa:phase7` | 46/46 PASS |
| `npm run qa:phase8` | 31/31 PASS |
| `npm run qa:ui` | 13/13 PASS |
| `npm run qa:ui:browser` | 13/13 PASS |
| `npm run qa:ui:media` | 14/14 PASS |
| `npm run qa:ui:phase5` | 12/12 PASS |
| `npm run qa:ui:phase6` | 7/7 PASS |
| `npm run qa:ui:phase7` | 20/20 PASS |
| `npm run qa:ui:phase8` | 15/15 PASS |

`prisma/dev.db` remained preserved at 425,984 bytes with last write time 2026-12-19 18:13:50.

### Phase 8 safety / accuracy notes

- Local analytics come only from real SuperReel DB records (publish jobs/history, automation executions/notifications). Meta metrics come only from official Graph Insights responses when synced.
- Unsupported/missing-permission/expired-token/rate-limited/not-synced metrics are shown explicitly as unavailable/error states, not as zero.
- Exports include metadata, filters, local data, Meta insight availability/status, and notes; they do not contain access tokens or credentials.
- No duplicate scheduler/publish path was introduced; Phase 6 scheduler and Phase 5 publish services remain the source of truth.

### Remaining external limitations (after Phase 8)

- Real Meta OAuth/Graph/Insights E2E remains unverified: no real `META_APP_ID`, `META_APP_SECRET`, configured redirect/app review, approved permissions, or authorized real test Pages were available.
- Meta Insights availability depends on Meta permissions, Page eligibility, API support, and rate limits; unavailable metrics are reported explicitly.
- Official Facebook Page Story publishing remains unsupported through the current Graph/Page endpoints; the manual workflow is the only supported Story path.
- Windows installer packaging was completed in Phase 9 (see below).
- Phase 9 (stability/performance/packaging/icon/installer/release) was implemented and verified after Phase 8.

## Phase 9 completed (Production polish, data safety, Windows installer)

Phase 9 was implemented on top of the preserved Phase 1–8 codebase. No Phase 1–8 behavior was rebuilt or removed, Phase 6 remains the only real publishing/scheduler path, and all QA used isolated SQLite databases under `artifacts/qa-runtime/` plus the local mock Meta server. `prisma/dev.db` was never reset, deleted, overwritten, or migrated.

### Phase 9 implementation

- **Electron security/runtime hardening (`src/main/index.ts`, `src/preload/index.ts`):**
  - Single-instance lock, context isolation, `nodeIntegration: false`, `webSecurity: true`, guarded `shell.openExternal` (http/https only), popup blocking via `setWindowOpenHandler`, and graceful `stopBackend`/`disconnectDb` on quit.
  - Persistent startup diagnostics at `<userData>/logs/startup.log` with `uncaughtException`/`unhandledRejection` capture (needed because packaged Windows GUI stdout is silent).
  - `app:getRuntimePaths` intentionally omits `databaseUrl` so connection strings are never exposed to the renderer.
- **Centralized runtime paths (`src/main/runtimePaths.ts`):** packaged mode uses Electron `userData` (`data/superreel.db`, `Media`, `BrowserProfiles`, `logs`, `backend-port.txt`) and resolves packaged `prisma/schema.prisma`, migrations, and Prisma engines from `extraResources`; dev mode keeps `prisma/dev.db` unless explicitly overridden. `SUPERREEL_USER_DATA_DIR` supports isolated runtime QA.
- **Safe DB init/migrations (`src/main/db.ts`):**
  - Single coherent migration path: backup the existing DB to `superreel.db.backup-<timestamp>` before any migration, then apply built-in SQL migration files in order (no Prisma CLI/Electron-exe spawn from the packaged app).
  - Packaged installs never touch the project's `prisma/dev.db`; dev auto-migration is limited to explicit `DATABASE_URL` override / `SUPERREEL_AUTO_MIGRATE=1` / isolated QA-temp DB paths.
  - Conservative schema fingerprints/baseline handling; no auto-reset, delete, or overwrite of existing user DB; migration failure leaves backup intact and reports a clear startup error.
- **Packaged backend lifecycle (`src/main/server.ts`, `src/main/routes/index.ts`):** local Express bind to `127.0.0.1` on `PORT` with automatic free-port fallback, active port published in `backend-port.txt`, `/api/runtime` exposes safe path/port/version metadata (no secrets or connection strings), and init failure tears down any listening server (`closeIdleConnections`). Graceful shutdown stops scheduler, browser sessions, HTTP listener, and Prisma connection.
- **Windows icon & NSIS installer (`package.json`, `build/icon.ico`, `build/icon.png`, `resources/icon.png`):**
  - `npm run dist:win` builds an x64 NSIS per-user installer with customizable install directory, Desktop/Start Menu shortcuts, and the SuperReel icon.
  - `build.win.signAndEditExecutable=false` and `forceCodeSigning=false` avoid the winCodeSign symlink extraction privilege error on the build machine (installer is unsigned; Windows SmartScreen may warn).
  - Packaging fix: generated `node_modules/.prisma` is included via an explicit `files` `{ from, to, filter }` entry and `asarUnpack`, because electron-builder's default `node_modules` walker only includes declared dependencies and otherwise omits `.prisma/client/default`, causing packaged startup to fail.
- **UI polish (`SettingsPage.tsx`, `Sidebar.tsx`, `Topbar.tsx`, `src/renderer/src/lib/api.ts`):**
  - Storage & diagnostics displays real runtime mode/version, user data folder, DB/media/profile/log paths, active backend port, and backup/data-safety notes; packaged vs dev Meta credential guidance is explicit.
  - Global search placeholder honestly states it is unsupported in this release; Story auto-publishing remains explicitly manual-only; Analytics topbar subtitle added; sidebar status no longer claims an unfinished phase.
- **QA/support fixes:** `auditService.ts` ignores Prisma `P2003` stale-FK audit errors; `accountService.ts` pre-checks/catches duplicate `metaUserId` (`P2002`) with a clear error; `mock-meta.mjs` allocates unique `mock_user_<n>` per OAuth code; `SchedulerPage.tsx` and `qa-ui-phase6.mjs` target the newly created schedule row; `qa-ui-phase8.mjs`, `qa-ui-phase5.mjs` wait for async capability/content; new `scripts/qa-phase9.mjs`, `scripts/qa-phase9-ui.mjs`, `scripts/qa-phase9-install.mjs`.

### Final Phase 9 verification

All QA used mock Meta at `http://127.0.0.1:4399`, isolated DBs under `artifacts/qa-runtime/`, and no real Facebook/Meta account.

| Test | Result |
|---|---:|
| `npm run typecheck` | PASS |
| `npm run build` | PASS |
| `npx prisma migrate status` (isolated DB `phase9-runtime.db`) | 7 migrations found; schema up to date |
| `node scripts/qa-regression-legacy.mjs --seed qa:phase1 qa:phase2 qa:phase3 qa:phase4 qa:phase5 qa:phase6 qa:ui qa:ui:browser qa:ui:media qa:ui:phase5 qa:ui:phase6` | 14/14, 19/19, 28/28, 21/21, 22/22, 22/22, 13/13, 13/13, 14/14, 12/12, 7/7 PASS |
| `npm run qa:phase6:restart` | 24/24 PASS |
| `npm run qa:phase7` / `npm run qa:ui:phase7` | 46/46 / 20/20 PASS |
| `npm run qa:phase8` / `npm run qa:ui:phase8` | 31/31 / 15/15 PASS |
| `npm run qa:phase9` | 21/21 PASS |
| `npm run qa:phase9:ui` | 26/26 PASS (all 13 pages + honest unsupported/manual-only states + settings diagnostics) |
| `npm run qa:phase9:install` | 9/9 PASS |

Packaged smoke test (`release/win-unpacked/SuperReel.exe` with isolated `SUPERREEL_USER_DATA_DIR` under `artifacts/qa-runtime/packaged-smoke-userdata` and mock Meta): verified `startup.log` reached `App ready → Backend started successfully → Main window created`, `/api/runtime` reported `mode=packaged` with the DB inside isolated userData, `/api/health` was OK, a settings write persisted across a full process restart, and the DB file remained at the same path without reset.

Final release artifacts in `release/` (rebuilt after all source fixes):

- `release/SuperReel-Setup-0.1.0.exe` — 110,491,365 bytes (105.4 MB), 2026-12-22 9:12:01 PM
- `release/SuperReel-Setup-0.1.0.exe.blockmap` — 103,629 bytes, 2026-12-22 9:12:04 PM
- `release/win-unpacked/SuperReel.exe` — 188,784,128 bytes (180.0 MB), 2026-12-22 9:11:22 PM
- `release/builder-debug.yml` — 7,337 bytes

`prisma/dev.db` remained preserved at 425,984 bytes with last write time 2026-12-19 18:13:50 PM.

### Remaining external limitations (after Phase 9)

- Real Meta OAuth/Graph/Insights E2E remains unverified: no real `META_APP_ID`, `META_APP_SECRET`, approved permissions, or authorized real test Pages were available.
- Official Facebook Page Story auto-publishing remains unsupported through the current Graph/Page endpoints; manual Browser Manager workflow only.
- The Windows installer is unsigned; Windows SmartScreen may warn on first run.
- Global search is not implemented in this release and is shown as unsupported rather than as a broken control.

## Independent final release-readiness audit (2026-12-23 / 2026-12-24)

Independent verification was performed on the existing Phase 1–9 build and artifacts without rebuilding, resetting, or modifying real user data. `prisma/dev.db` remained 425,984 bytes, 2026-12-19 18:13:50 PM, SHA-256 `0DA7FC2C442D4021195D75B74B90E91801DE69A05291646D8A2532DD30F33485` before and after the audit.

| Check | Result | Evidence |
|---|---|---|
| Release artifacts exist / valid PE | PASS | `release/SuperReel-Setup-0.1.0.exe` 110,491,365 bytes (MZ/PE i386 NSIS stub, NotSigned); `.blockmap` 103,629 bytes; `release/win-unpacked/SuperReel.exe` 188,784,128 bytes (MZ/PE x64, NotSigned) |
| Packaged Prisma / migrations / no `.env` | PASS | `app.asar` contains `/node_modules/.prisma/client/default.js` + `default.d.ts` and no `.env*`; `app.asar.unpacked/node_modules/.prisma/client/` has `default.js`, `query_engine-windows.dll.node`, `schema.prisma`; `resources/prisma/` has `schema.prisma` and 7 migration folders |
| Packaged runtime + Prisma init, no dev server/DB | PASS | Launched `win-unpacked/SuperReel.exe` with isolated `SUPERREEL_USER_DATA_DIR` (no Vite/dev server running): `/api/runtime` `mode=packaged`, DB under isolated userData, `/api/health` OK, 7 `_prisma_migrations` applied, `startup.log` clean |
| Production-like DB persistence / safe migration | PASS | Fresh packaged launch created `data/superreel.db` + 4 pre-migration backups, setting `audit.marker=persisted` survived restart; legacy 4-migration DB with `audit.upgrade.marker=pre-upgrade-value` was safely upgraded to 7 migrations with backup created and marker preserved |
| Port conflict / clean shutdown / encrypted tokens | PASS | With 4310 blocked, packaged app fell back to 4311; mock OAuth stored encrypted token (`encryptedAccessToken` length 89, no plaintext mock token); `CloseMainWindow()` exited cleanly and closed the port; restarting reclaimed 4310 with account + settings intact |
| Actual Windows installer experience in isolated dirs | PASS | Silent install to `artifacts/qa-runtime/` succeeded (exit 0), Start Menu shortcut + HKCU uninstall entry created, `SuperReel.exe` launched with 13/13 pages and packaged userData diagnostics (17/17 installed UI checks), settings survived restart; re-install over existing install preserved userData/marker; uninstall (exit 0) removed app/shortcuts/registry while preserving `%AppData%`-equivalent userData DB |
| QA reruns (isolated DBs + mock Meta) | PASS | `typecheck`, `build`, isolated `prisma migrate status` (7 migrations); legacy 11/11 (`14/14, 19/19, 28/28, 21/21, 22/22, 22/22, 13/13, 13/13, 14/14, 12/12, 7/7`), `qa:phase6:restart` 24/24, `qa:phase7` 46/46, `qa:ui:phase7` 20/20, `qa:phase8` 31/31, `qa:ui:phase8` 15/15, `qa:phase9` 21/21, `qa:phase9:ui` 26/26, `qa:phase9:install` 9/9 |
| Intermittent UI timing on rapid back-to-back runs | OBSERVED / RESOLVED ON CLEAN RERUN | First chained run hit UI timeout/fetch races in `qa:ui`, `qa:ui:browser`, `qa:ui:media`, `qa:ui:phase5`, `qa:ui:phase6`, `qa:ui:phase7`, `qa:ui:phase8`, `qa:phase9`, `qa:phase9:ui`; all passed when rerun with clean processes and startup settle time (no source changes required) |
| Real Meta OAuth/Graph/Insights E2E | NOT VERIFIED | Requires real Meta credentials, approved permissions, and authorized Pages |
| Official Facebook Page Story auto-publishing | NOT APPLICABLE | Unsupported by current Graph/Page endpoints; manual Browser Manager workflow only |
| Installer Authenticode signature | NOT VERIFIED / UNSIGNED | `Get-AuthenticodeSignature` reports `NotSigned`; Windows SmartScreen warning possible |

Isolation nuance: `SUPERREEL_USER_DATA_DIR` overrides SuperReel's `runtimePaths` (`data`, `Media`, `BrowserProfiles`, `logs`, `backend-port.txt`) but not Electron's internal Chromium profile directory; isolated packaged tests therefore never wrote a DB/settings/media into real `%AppData%\SuperReel`, while dev-mode QA (`npm run dev`) uses real `%AppData%\SuperReel` as usual. No real `%AppData%\SuperReel\data\superreel.db`, Start Menu shortcut, or uninstall registry entry was created or modified by the audit.

