# SuperReel

**Authorized use only.** Manage only Facebook accounts and Pages you own or are explicitly authorized to administer.

SuperReel is a Windows Electron desktop app with a local Express backend, React/TypeScript UI, SQLite/Prisma database, Meta OAuth/Graph integration, media indexing, and a managed Playwright browser workspace.

## Current status

Implemented and verified through Phase 9 (mock Meta + isolated QA databases; no real Meta E2E):

- **Phase 1 - foundation:** Electron shell, local API, SQLite schema/migrations, dashboard, navigation, account records, Page listing, media folder scan/indexing/search, settings persistence, history/schedule/task read endpoints.
- **Phase 2 - Meta integration:** official Meta OAuth login, single-use CSRF state, long-lived token exchange, token introspection, encrypted token storage, authorized Page sync, permission status, account disconnect, multi-Page selection.
- **Phase 3 - browser manager:** isolated Playwright persistent contexts per session, account-linked or unlinked sessions, multiple named tabs, open/refresh/switch/rename/close, Page reference linking, user-controlled scroll helpers, and a global Stop All control.
- **Phase 4 - media library:** folder create/rename/delete, disk import, base64 upload, drag-and-drop upload, image/video previews, metadata editing, status/tag/folder batch operations, checksum-based duplicate skipping, and audited local file operations.
- **Phase 5 - publishing:** official Graph publishing for Reels and picture posts, draft/confirmation flows, capability checks, per-Page results, real Post IDs, and honest failure history. Page Stories are saved as manual workflows only.
- **Phase 6 - scheduler:** calendar/list scheduling, duplicate prevention, due-job locking, stale-lock restart recovery, retry/reschedule on rate limits, scheduler-driven publishing, and genuine `PublishingHistory` sources.
- **Phase 7 - automation:** automation dashboard and task builder, one-time/recurring tasks, account/multi-Page/media selection, bounded retries/backoff, approval/reject workflow, execution history, deduplicated notifications, restart recovery, and graceful shutdown. Automation reuses the Phase 6 scheduler/publish path; it never runs a competing timer or fakes a publish.
- **Phase 8 - analytics & reporting:** Analytics page with overview cards, publishing trends/content-type charts, account/Page/content performance, and automation analytics. Date ranges: Today, Last 7/30/90 days, This month, Previous month, Custom (default timezone `Asia/Phnom_Penh`). Manual Meta Insights sync with last-synced status. CSV/JSON export and print-to-PDF report. Local DB metrics and official Meta Insights are separated; unavailable/unsupported/no-permission/not-synced values are shown explicitly (never fabricated as zero).
- **Phase 9 - production polish & Windows release:** Electron security/runtime hardening (single-instance lock, context isolation, no node integration, guarded external opens, persistent `startup.log`), safe packaged SQLite initialization under Windows `userData` with automatic pre-migration backups and a built-in SQL migration runner, local backend port fallback with `backend-port.txt` and clean shutdown, Windows icon (`build/icon.ico`), NSIS x64 installer (`npm run dist:win`), and UI polish with honest unsupported/blocked states.

Not implemented or not yet verified:

- Real Meta OAuth/Graph/Insights E2E with production credentials, approved permissions, and authorized test Pages.
- Official Facebook Page Story auto-publishing (unsupported by the current Graph/Page endpoints; manual Browser Manager workflow only).
- Code signing for the Windows installer (unsigned local build; Windows SmartScreen may warn).

## Setup

```bash
npm install
copy .env.example .env
```

Fill in `.env`, then initialize the database:

```bash
npm run prisma:generate
npx prisma migrate dev
```

Start the desktop app:

```bash
npm run dev
```

The local backend listens on `127.0.0.1:4310`; the Vite renderer starts on `http://localhost:5173`.

## Windows installer and production data

Build the Windows x64 NSIS installer with:

```bash
npm run build
npm run dist:win
```

The release artifacts are written to `release/`:

- `release/SuperReel-Setup-1.0.0.exe` — NSIS x64 installer (per-user install, optional install directory, Desktop and Start Menu shortcuts, custom `build/icon.ico` icon)
- `release/SuperReel-Setup-1.0.0.exe.blockmap` — delta-update block map
- `release/win-unpacked/SuperReel.exe` — unpacked application for smoke testing

Packaged installs store all persistent data outside the install directory, under Electron `userData` (`%AppData%\SuperReel` for a per-user install):

| Data | Location |
|---|---|
| SQLite database | `%AppData%\SuperReel\data\superreel.db` |
| Pre-migration DB backups | `%AppData%\SuperReel\data\superreel.db.backup-<timestamp>` |
| Imported media | `%AppData%\SuperReel\Media` |
| Browser profiles | `%AppData%\SuperReel\BrowserProfiles` |
| Startup/diagnostics log | `%AppData%\SuperReel\logs\startup.log` |
| Active backend port | `%AppData%\SuperReel\backend-port.txt` |

- **Install:** run `release\SuperReel-Setup-1.0.0.exe` and choose an install directory (per-user install; Desktop/Start Menu shortcuts optional). Launch from the Start Menu shortcut or the installed `SuperReel.exe`.
- **Install/upgrade:** the app creates the database if missing, backs up the existing database to `superreel.db.backup-<timestamp>` (plus `-wal`/`-shm` siblings) before applying migrations, and never resets, deletes, or overwrites existing user data. On migration failure, startup reports a clear error and leaves the backed-up database intact for recovery.
- **Backup and restore:** close SuperReel, then copy the entire `%AppData%\SuperReel` folder (database, `Media`, `BrowserProfiles`, settings) to a safe backup location. To restore, close SuperReel, replace `%AppData%\SuperReel` with the backup copy (or restore just `data\superreel.db` and its `.backup-<timestamp>` file if rolling back a migration), and relaunch. Do not restore a database while the app is running.
- **Uninstall:** the NSIS uninstaller removes the application and shortcuts; Windows `userData` (`%AppData%\SuperReel`) is preserved by design. Back up that folder before uninstalling if you want to keep or move your data.
- **Settings page → Storage & diagnostics** displays the active runtime mode, user data folder, DB/media/profile/log paths, and local backend port for the running instance.
- The local Express backend binds to `127.0.0.1` on `PORT` (default `4310`) or the next free local port, writes the active port to `backend-port.txt`, and stops scheduler/browser sessions, HTTP listener, and DB connection on shutdown.
- Packaged builds do **not** read `.env` from the install directory. To enable Meta OAuth in a packaged install, set `META_APP_ID`, `META_APP_SECRET`, `META_REDIRECT_URI`, and `APP_ENCRYPTION_KEY` in the process/user environment before launching, then restart SuperReel. Without them, Meta OAuth stays disabled instead of using fake credentials.
- This installer is unsigned (`signAndEditExecutable=false` avoids a winCodeSign symlink extraction privilege failure on the build machine), so Windows SmartScreen may show an unsigned-app warning.

## Environment variables

See `.env.example`. Important values:

- `DATABASE_URL` — SQLite database path in development only (packaged installs use `%AppData%/SuperReel/data/superreel.db` and ignore `.env`)
- `APP_ENCRYPTION_KEY` — 32-byte base64 or 64-character hex key used for AES-256-GCM token encryption
- `META_APP_ID`, `META_APP_SECRET`, `META_REDIRECT_URI` — required for real Meta OAuth
- `META_GRAPH_BASE_URL`, `META_OAUTH_BASE_URL` — optional overrides for local mock testing only
- `SUPERREEL_USER_DATA_DIR` — optional override for Electron `userData` (used for isolated packaged QA)
- `SUPERREEL_BROWSER_HEADLESS=1` — optional; runs managed browser sessions headlessly for QA
- `SUPERREEL_AUTO_MIGRATE=1` — optional dev-only opt-in for automatic migrations on an explicit `DATABASE_URL` override

Generate an encryption key with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

## Meta setup

1. Create a Meta Developer app.
2. Configure Facebook Login and Graph API access.
3. Set the OAuth redirect URI to `http://localhost:4310/api/auth/meta/callback` (or the configured value).
4. Request only the permissions needed for the features you will use:
   `pages_show_list`, `pages_manage_posts`, `pages_read_engagement`, `pages_manage_metadata`.
   Phase 8 Page Insights sync uses official Graph API Insights endpoints for authorized Pages and may require additional approved permissions/feature access depending on the Page/app/Meta review state.
5. Test with authorized test users and Pages first. Some permissions require Meta App Review.
6. Real Meta credentials and approved permissions are still required for live OAuth/Graph/Insights integration testing. This repository's automated QA uses a local mock Meta server only and does **not** prove real Meta production behavior.

## Security and compliance boundaries

- No Facebook passwords are stored.
- User and Page tokens are encrypted at rest and are never returned to the renderer.
- OAuth state is single-use and expires after 10 minutes.
- Browser sessions use isolated, user-controlled Playwright contexts.
- No cookie import/theft, CAPTCHA or 2FA bypass, stealth/fingerprint evasion, or fake engagement automation.
- Publishing uses official Meta Graph APIs only. Reels and picture posts record genuine Post IDs; unsupported Story publishing is a manual workflow and is never simulated.
- Automation execution is DB-backed, deduplicated, locked per task, and finalized only from real `PublishJob` results.
- Meta tokens are never exposed to the renderer; approval and history screens show status and references only.

## Analytics & reporting (Phase 8)

The Analytics page provides:

- **Overview:** local published/failed/manual/cancelled/scheduled totals and success rate for the selected range.
- **Publishing performance:** by-day outcomes and content-type breakdown charts (local DB data).
- **Account/Page performance:** local per-account and per-Page outcome tables.
- **Content performance:** local per-post/content rows with search/sort and filters.
- **Automation analytics:** local task run/published/failed/manual-action/approval counts.
- **Meta Page Insights:** official Graph API metrics for authorized Pages after manual sync.

### Local analytics vs official Meta Insights

- **Local analytics** are computed from real SuperReel SQLite records (`PublishJob`, `PublishingHistory`, automation executions/notifications). They reflect what SuperReel actually recorded.
- **Meta Insights** are fetched only from official Meta Graph API endpoints for authorized connected Pages when you click **Sync Meta insights**.
- The UI/export keeps these sources separate. A real reported zero is shown as `0`. Missing/unsupported/not-synced/no-permission/rate-limited/error values are shown as unavailable (`N/A`/status + note), never as fake zeros.

### Date ranges and timezone

Supported ranges: **Today, Last 7 days, Last 30 days, Last 90 days, This month, Previous month, Custom**.

The default analytics timezone is `Asia/Phnom_Penh` (also used by scheduler defaults). Custom ranges use explicit from/to dates and are interpreted consistently for local analytics and Meta Insights requests.

### Sync Meta Insights

1. Connect an authorized Facebook account and sync Pages (Phase 2).
2. Open **Analytics**.
3. Select range/filters.
4. Click **Sync Meta insights**.
5. Review per-metric status/value and **Last synced** timestamp. If a metric is unavailable, the UI shows the reason/status instead of inventing data.

### Exports

- **CSV export:** downloads a multi-section report containing report metadata/filters, local publishing/account/page/content/automation sections, Meta Insights status/values, and data-integrity notes.
- **JSON export:** downloads the full structured analytics payload.
- **PDF report:** use **Export PDF** (print-report window) and save/print as PDF. This is a safe browser print workflow (no extra PDF dependency).

Exports never include access tokens or credentials.

## Verification scripts

```bash
npm run typecheck
npm run build
npm run qa:phase1          # API/DB foundation checks
npm run qa:phase2          # Meta OAuth/token/Page checks against the local mock
npm run qa:phase3          # browser session/tab lifecycle checks
npm run qa:phase4          # media folder/import/upload/preview/batch checks
npm run qa:phase5          # publishing/history checks
npm run qa:phase6          # scheduler checks
npm run qa:phase6:restart  # restart/recovery E2E
npm run qa:phase7          # automation backend checks
npm run qa:phase8          # analytics/reporting backend checks (mock Meta + isolated DB)
npm run qa:ui              # renderer navigation/account/settings checks
npm run qa:ui:browser      # browser manager UI checks
npm run qa:ui:media        # media library UI checks
npm run qa:ui:phase5       # publishing UI checks
npm run qa:ui:phase6       # scheduler UI checks
npm run qa:ui:phase7       # automation UI checks
npm run qa:ui:phase8       # analytics UI checks (mock Meta + isolated DB)
npm run qa:phase9          # Electron security/runtime/DB/runtime-path checks
npm run qa:phase9:ui       # all-page UI polish and honest-state checks
npm run qa:phase9:install  # Windows installer/release artifact checks
```

All QA scripts use isolated databases under `artifacts/qa-runtime/` and the local mock Meta server. They never reset `prisma/dev.db`. `scripts/qa-regression-legacy.mjs` is a convenience harness that starts the mock/app and runs selected legacy QA scripts in one isolated environment.

For Phase 2/3 QA, start the mock Meta server and app with test overrides:

```bash
npm run qa:meta-mock
```

In another terminal:

```powershell
$env:META_APP_ID='test_app_id'
$env:META_APP_SECRET='test_app_secret'
$env:META_GRAPH_BASE_URL='http://127.0.0.1:4399'
$env:META_OAUTH_BASE_URL='http://127.0.0.1:4399/oauth/authorize'
$env:SUPERREEL_BROWSER_HEADLESS='1'
npm run dev
```

Real Meta OAuth requires real credentials and authorized Pages; no real credentials are bundled.

## Scripts

- `npm run dev` — start Electron, Vite, and the local backend
- `npm run build` — production build
- `npm run typecheck` — type-check main and renderer
- `npm run prisma:generate` — generate Prisma client
- `npm run prisma:migrate` — run dev migration
- `npm run dist:win` — build Windows x64 NSIS installer into `release/` (requires `build/icon.ico`)
- `node scripts/qa-regression-legacy.mjs --seed qa:phase1 qa:phase2 qa:phase3 qa:phase4 qa:phase5 qa:phase6 qa:ui qa:ui:browser qa:ui:media qa:ui:phase5 qa:ui:phase6` — run Phase 1–6 backend/UI QA on one isolated DB

## Release a new version

Installed apps look for a newer version on GitHub Releases when they open and every 4 hours. When there is one, a bar with **Update now** appears at the top of the app.

1. Merge your changes into `main`.
2. Run `npm version patch` (1.0.0 becomes 1.0.1). Use `minor` for 1.1.0 or `major` for 2.0.0.
3. Run `git push --follow-tags`.

GitHub Actions (`.github/workflows/release.yml`) then builds the installer and publishes it. Do not delete `latest.yml` or the `.blockmap` file from a release: the app needs them to update.

People on a version without the update bar must install 1.0.0 or later once by hand.
