<div align="center">

<img src="docs/images/logo.png" width="96" alt="SuperReel logo">

# SuperReel

**Plan, publish and automate your Facebook Pages from one Windows app.**<br>
Your posts, media and logins stay on your own PC.

[![Version](https://img.shields.io/github/v/release/leang-dot/SuperReel?label=version&color=3b82f6)](https://github.com/leang-dot/SuperReel/releases/latest)
[![Release build](https://img.shields.io/github/actions/workflow/status/leang-dot/SuperReel/release.yml?label=release%20build)](https://github.com/leang-dot/SuperReel/actions/workflows/release.yml)
![Windows x64](https://img.shields.io/badge/Windows-x64-3b82f6)

### [Download for Windows](https://github.com/leang-dot/SuperReel/releases/latest)

[Features](#features) · [How it works](#how-it-works) · [Install](#install) · [Develop](#develop) · [Release](#release-a-new-version)

<picture>
<source media="(prefers-color-scheme: light)" srcset="docs/images/dashboard-light.png">
<img src="docs/images/dashboard.png" width="920" alt="SuperReel dashboard with posts that need attention, totals, upcoming posts and recent activity">
</picture>

<sub>All screenshots use made-up demo data.</sub>

</div>

> [!IMPORTANT]
> **Authorized use only.** Manage only Facebook accounts and Pages you own or have permission to manage.

## Features

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/images/scheduler.png" alt="Month calendar with scheduled and published posts">
<h3>Schedule on a calendar</h3>
See the day, week or month. SuperReel checks for due posts every 15 seconds while it is open, and picks up again after a restart.
</td>
<td width="50%" valign="top">
<img src="docs/images/automation.png" alt="Automation task waiting for approval, with picture, Pages and caption">
<h3>Automate, with your approval</h3>
Repeat posts on a schedule. Turn on approval to see the picture, Pages and caption before anything is published.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/images/analytics.png" alt="Analytics page with totals and charts">
<h3>See what worked</h3>
Charts by day, Page and content type. Export to CSV, JSON or PDF. Missing numbers are shown as missing, never as zero.
</td>
<td width="50%" valign="top">
<img src="docs/images/update.png" alt="Update bar offering version 0.0.2">
<h3>Update with one press</h3>
When a new version is out, a bar appears at the top. Press <b>Update now</b> and the app installs it and opens again.
</td>
</tr>
</table>

| Also inside | What it does |
|---|---|
| **Reels and pictures** | Publish to several Pages at once, with a separate result for each Page |
| **Media Library** | Folders, previews, tags and duplicate checks for pictures and videos |
| **Browser Manager** | Separate browser sessions, so each account keeps its own login |
| **Publishing History** | Every success and failure, with the real Facebook post ID |
| **Stories** | Prepared here, then posted by hand. SuperReel does not publish Stories automatically |

## How it works

Everything runs on your PC. Only Facebook login, the Facebook website and Meta's official Graph API are on the internet side, plus GitHub when the app checks for updates.

<img src="docs/images/system.png" alt="System map: the React window calls a local API, which runs the account, browser, media, analytics and publish services. They save to local storage and connect to Facebook.">

**What happens to one post**

```mermaid
flowchart LR
    A[Choose media<br>and Pages] --> B{When?}
    B -->|Now| E[Publish service]
    B -->|Later| C[Scheduler]
    B -->|Repeat| D[Automation]
    D --> G{Approval on?}
    G -->|Yes| H[You approve]
    G -->|No| C
    H --> C
    C -->|When due| E
    E --> F[Meta Graph API]
    F --> I[Published]
    F --> J[Failed,<br>with the reason]
    F --> K[Not confirmed,<br>check on Facebook]
```

If Facebook does not confirm a post, SuperReel asks you to check the Page first, so the same post is not sent twice.

**Built with** Electron 33 · React 18 · TypeScript · Tailwind CSS · Express · Prisma and SQLite · Playwright

For a closer look at each feature, download [`docs/superreel-architecture.html`](docs/superreel-architecture.html) and open it in a browser.

## Install

1. Download `SuperReel-Setup-<version>.exe` from the [latest release](https://github.com/leang-dot/SuperReel/releases/latest).
2. Open it. The app is not code signed yet, so Windows may warn about an unknown publisher. Choose **More info**, then **Run anyway**.
3. Follow the three setup steps on the Dashboard: add your Meta app ID and secret, connect an account, add media.

You need your own Meta app. See [Meta setup](#meta-setup).

> [!NOTE]
> **Current state:** features are tested against a local copy of Meta's API. Publishing with a real Meta app and real Pages has not been fully tested yet, so try it on a test Page first.

## Your data is safe

- No Facebook passwords are stored.
- Facebook tokens are encrypted (AES-256-GCM) and never sent to the app window.
- The local API accepts calls only from this PC, and only with a secret token.
- Publishing uses Meta's official API only. No fake engagement, CAPTCHA or 2FA bypass, or cookie import.
- The database is backed up before an update changes it.

## Develop

You need Windows, Node.js 22 or newer, and Git.

```powershell
git clone https://github.com/leang-dot/SuperReel.git
cd SuperReel
npm install
copy .env.example .env
```

Create an encryption key and paste it into `.env` as `APP_ENCRYPTION_KEY`:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Then prepare the database and start the app:

```powershell
npm run prisma:generate
npx prisma migrate dev
npm run dev
```

| Command | What it does |
|---|---|
| `npm run dev` | Start the app for development |
| `npm run typecheck` | Check the types |
| `npm run build` | Make a production build |
| `npm run dist:win` | Build the Windows installer into `release/` |
| `npm run qa:update` | Test the update bar |

<details>
<summary><b>Project folders</b></summary>

```text
src/main/        Electron main process, local API, services
src/preload/     Safe bridge between the window and the main process
src/renderer/    React screens
prisma/          Database schema and migrations
scripts/         Tests and the mock Meta server
docs/            System map and screenshots
```

</details>

<details>
<summary><b>Tests</b></summary>

```bash
npm run typecheck
npm run build
npm run qa:update          # update bar and installer hand-over checks
npm run qa:safety          # double-post, token and file safety checks
npm run qa:migrations      # database upgrade and backup checks
npm run qa:ui:fixes        # checks for repaired screens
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

</details>

<details>
<summary><b>Environment variables</b></summary>

See `.env.example`. Important values:

- `DATABASE_URL` — SQLite database path in development only (packaged installs use `%AppData%/SuperReel/data/superreel.db` and ignore `.env`)
- `APP_ENCRYPTION_KEY` — 32-byte base64 or 64-character hex key used for AES-256-GCM token encryption
- `META_APP_ID`, `META_APP_SECRET`, `META_REDIRECT_URI` — Meta app details for development. You can also enter the ID and secret in Settings
- `META_GRAPH_BASE_URL`, `META_OAUTH_BASE_URL` — optional overrides for local mock testing only
- `SUPERREEL_USER_DATA_DIR` — optional override for Electron `userData` (used for isolated packaged QA)
- `SUPERREEL_BROWSER_HEADLESS=1` — optional; runs managed browser sessions headlessly for QA
- `SUPERREEL_AUTO_MIGRATE=1` — optional dev-only opt-in for automatic migrations on an explicit `DATABASE_URL` override

</details>

<details>
<summary><b>Installer, data folders, backup and uninstall</b></summary>

Build the Windows x64 NSIS installer with:

```bash
npm run build
npm run dist:win
```

The release artifacts are written to `release/`:

- `release/SuperReel-Setup-<version>.exe` — NSIS x64 installer (per-user install, optional install directory, Desktop and Start Menu shortcuts, custom `build/icon.ico` icon)
- `release/SuperReel-Setup-<version>.exe.blockmap` — delta-update block map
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

- **Install:** run `release\SuperReel-Setup-<version>.exe` and choose an install directory (per-user install; Desktop/Start Menu shortcuts optional). Launch from the Start Menu shortcut or the installed `SuperReel.exe`.
- **Install/upgrade:** the app creates the database if missing, backs up the existing database to `superreel.db.backup-<timestamp>` (plus `-wal`/`-shm` siblings) before applying migrations, and never resets, deletes, or overwrites existing user data. On migration failure, startup reports a clear error and leaves the backed-up database intact for recovery.
- **Backup and restore:** close SuperReel, then copy the entire `%AppData%\SuperReel` folder (database, `Media`, `BrowserProfiles`, settings) to a safe backup location. To restore, close SuperReel, replace `%AppData%\SuperReel` with the backup copy (or restore just `data\superreel.db` and its `.backup-<timestamp>` file if rolling back a migration), and relaunch. Do not restore a database while the app is running.
- **Uninstall:** the NSIS uninstaller removes the application and shortcuts; Windows `userData` (`%AppData%\SuperReel`) is preserved by design. Back up that folder before uninstalling if you want to keep or move your data.
- **Settings page → Storage & diagnostics** displays the active runtime mode, user data folder, DB/media/profile/log paths, and local backend port for the running instance.
- The local Express backend binds to `127.0.0.1` on `PORT` (default `4310`) or the next free local port, writes the active port to `backend-port.txt`, and stops scheduler/browser sessions, HTTP listener, and DB connection on shutdown.
- **Meta app:** in an installed app, enter the app ID and secret in **Settings**. The app creates its own encryption key on first use. Setting `META_APP_ID` and `META_APP_SECRET` as environment variables also works and takes priority.
- This installer is unsigned (`signAndEditExecutable=false` avoids a winCodeSign symlink extraction privilege failure on the build machine), so Windows SmartScreen may show an unsigned-app warning.

</details>

<details>
<summary><b>Analytics, Meta Insights and exports</b></summary>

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

</details>

<details>
<summary><b>What each phase added</b></summary>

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

</details>

## Meta setup

1. Create a Meta Developer app.
2. Configure Facebook Login and Graph API access.
3. Set the OAuth redirect URI to `http://localhost:4310/api/auth/meta/callback` (or the configured value).
4. Request only the permissions needed for the features you will use:
   `pages_show_list`, `pages_manage_posts`, `pages_read_engagement`, `pages_manage_metadata`.
   Phase 8 Page Insights sync uses official Graph API Insights endpoints for authorized Pages and may require additional approved permissions/feature access depending on the Page/app/Meta review state.
5. Test with authorized test users and Pages first. Some permissions require Meta App Review.
6. Real Meta credentials and approved permissions are still required for live OAuth/Graph/Insights integration testing. This repository's automated QA uses a local mock Meta server only and does **not** prove real Meta production behavior.

## Release a new version

Installed apps look for a newer version on GitHub Releases when they open and every 4 hours. When there is one, a bar with **Update now** appears at the top of the app.

1. Merge your changes into `main`.
2. Run `npm version patch` (0.0.1 becomes 0.0.2). Use `minor` for 0.1.0 or `major` for 1.0.0.
3. Run `git push --follow-tags`.

GitHub Actions (`.github/workflows/release.yml`) then builds the installer and publishes it. Do not delete `latest.yml` or the `.blockmap` file from a release: the app needs them to update.

People on a version without the update bar must install 0.0.1 or later once by hand.
