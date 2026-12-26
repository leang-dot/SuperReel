# SuperReel fix list

Last updated: 2026-12-26

**Status: every 🔥, 🟠 and 🟡 item is fixed and tested against a fake Facebook server.** Nothing has been tested with real Facebook yet, so start with a test Page (see the end of this list).

The line numbers and problems below describe the code *before* the fixes.

| Mark | Meaning |
|---|---|
| 🔥 | Critical: fix first |
| 🟠 | High |
| 🟡 | Medium |
| ⚪ | Small cleanup |

**Reviews included:** backend ✅, frontend ✅, UX ✅, UI ✅, database ✅

**How sure are we?**
- **Reproduced**: seen in a simulation or on the running app
- **Code**: found by reading the code, not yet reproduced
- **Likely**: probable, still needs checking

Service files are in `src/main/services/`. Page and component files are in `src/renderer/src/`.

---

## 🔥 Critical

### [x] 🔥 1. Automation can post the same content twice
- **Problem:** without the approval step, a task can be queued again before its first post finishes. One one-time task made 2 posts.
- **Where:** `automationEngineService.ts:99, 162, 222-225`
- **Fix:** clear `nextRunAt` (or use a `queued` state) until the run finishes. Identify each run by task and due time.
- **Evidence:** Reproduced

### [x] 🔥 2. Any website can reach the app's local API
- **Problem:** the API has no login and accepts any origin. A malicious web page could read media, post to Pages or delete accounts while the app is open. Some newer browsers may ask first.
- **Where:** `src/main/server.ts:35`; scan and import accept any file path in `mediaService.ts:296, 383`
- **Fix:** require a secret token, new at each launch, on every route except the OAuth callback. Allow only known Origin and Host values.
- **Evidence:** Open access reproduced with read-only requests; the harmful actions were not tried

### [x] 🔥 8. Editing a scheduled post silently changes its time
- **Problem:** when the post's timezone differs from the PC's, saving an edit moves the post. A 10:00 UTC post moved to 17:00 UTC with nothing changed, and the app still showed a green success message. Phnom Penh posts are safe on this PC.
- **Where:** `pages/SchedulerPage.tsx:14-20, 76`; same pattern in `pages/AutomationPage.tsx:63-69, 203-205`
- **Fix:** show the time in the post's own timezone, and show the final time before saving.
- **Evidence:** Reproduced in Scheduler; Automation from code

### [x] 🔥 31. New users can't connect Facebook from inside the app
- **Problem:** without Meta credentials, both "Connect with Meta" buttons are disabled. The only help is a list of `.env` names, but the installed app ignores `.env`.
- **Where:** `pages/SettingsPage.tsx:114`, `pages/AccountsPage.tsx`
- **Fix:** add credential fields and a "Test connection" button in Settings, plus a setup checklist on the Dashboard.
- **Evidence:** Reproduced with simulated empty responses

---

## 🟠 High

### [x] 🟠 3. Closing or crashing while publishing can post again
- **Where:** `src/main/index.ts:188`, `schedulerService.ts:258-261`
- **Fix:** wait for publishing to finish before quitting. After a crash, mark unfinished posts "Needs verification" instead of rescheduling them. Save Meta IDs between steps.
- **Evidence:** Recovery problem reproduced; quit problem from code

### [x] 🟠 4. Publish and Retry can overlap and create duplicates
- **Where:** `publishService.ts:380-386, 435-442, 458-466`
- **Fix:** claim each item in one database step before publishing. Keep the Meta call separate from saving the result.
- **Evidence:** Code

### [x] 🟠 5. Pause and Stop don't cancel a queued post
- **Problem:** the queued post still publishes, and a paused recurring task can turn itself back on.
- **Where:** `automationService.ts:432-446`, `automationEngineService.ts:368-372`
- **Fix:** cancel linked jobs, and keep the paused or stopped state when a run ends.
- **Evidence:** Pause reproduced; Stop from code

### [x] 🟠 6. Automation retries are counted wrongly
- **Problem:** retries count over the task's whole life, so one failure after several good days can disable it. Rate-limit rescheduling also never sees errors from individual Pages.
- **Where:** `automationEngineService.ts:161-162, 264, 344`, `schedulerService.ts:231`
- **Fix:** count retries per run, and return typed errors for each Page.
- **Evidence:** Code

### [x] 🟠 7. Publish errors disappear from the screen
- **Where:** `components/publishing/PublishComposer.tsx:126-127`; same pattern in `pages/AccountsPage.tsx:155-156` and `pages/PagesPage.tsx:88-89`
- **Fix:** reload first, then show the error, or keep loading errors and action errors separate.
- **Evidence:** Code

### [x] 🟠 9. Reconnecting an expired account shows "connection failed"
- **Problem:** the message appears after about 3 seconds, while the user is still logging in.
- **Where:** `pages/AccountsPage.tsx:59-75`
- **Fix:** check the result of that login attempt, not the old account status.
- **Evidence:** Code

### [x] 🟠 10. Recurring tasks can't be edited after they start
- **Where:** `pages/AutomationPage.tsx:235`, `automationService.ts:224`
- **Fix:** send only changed schedule fields, and skip the past-date check when the start time is unchanged.
- **Evidence:** Code

---

## 🟡 Medium

### [x] 🟡 11. A short network problem can block publishing
- **Where:** `accountService.ts:158, 272`, `publishService.ts:102`
- **Fix:** mark an account as failed only for real token errors (Meta code 190).
- **Evidence:** Code

### [x] 🟡 12. The default Facebook Graph API version is old
- **Problem:** the app defaults to v20.0. The backend review says Meta lists it as expired on 2026-09-24.
- **Where:** `metaService.ts:41-42`
- **Fix:** move to a supported version and retest every Meta call.
- **Evidence:** Default version from code; expiry date reported by the review

### [x] 🟡 13. Reels may show "Published" too early
- **Where:** Reels publishing in `publishService.ts` / `metaService.ts` (exact line to be found)
- **Fix:** check the video's processing status before marking it published.
- **Evidence:** Likely

### [x] 🟡 14. Hashtag edits on scheduled posts are not published
- **Where:** `pages/SchedulerPage.tsx:74-75, 89`, `schedulerService.ts:139, 173`
- **Fix:** store the caption and hashtags separately, and join them when publishing.
- **Evidence:** Code

### [x] 🟡 15. Drafts are a dead end
- **Problem:** drafts lose their chosen time, don't appear in the Scheduler and can't be reopened.
- **Where:** `pages/SchedulerPage.tsx:200`, `schedulerService.ts:55, 92`
- **Fix:** add "Continue editing", "Publish" and "Schedule" to drafts, and keep their time.
- **Evidence:** Reproduced (a draft offers only Cancel); lost time from code

### [x] 🟡 16. Some buttons and filters don't work properly
- [x] **Export PDF** does nothing: `pages/AnalyticsPage.tsx:103`, `src/main/index.ts:69-75`. Use Electron's `printToPDF`.
- [x] **History Reset** reuses the old filters: `pages/HistoryPage.tsx:111` (reproduced)
- [x] **Top-bar Refresh** is ignored by Scheduler, History, Analytics, Settings, Reels, Posts and Stories
- [x] **History "From" date** starts at 07:00 local time on this PC: `publishService.ts:526`
- **Evidence:** Code, except where marked reproduced

### [x] 🟡 17. One display error can blank the whole app
- **Fix:** add an error boundary around each page.
- **Evidence:** Code

### [x] 🟡 18. Slow responses can replace newer data
- **Where:** Analytics, `pages/MediaLibraryPage.tsx:104-127`, `pages/PagesPage.tsx:51-55`
- **Fix:** cancel or ignore old requests. TanStack Query could handle this.
- **Evidence:** Likely

---

## ⚪ Small cleanup

- [x] ⚪ 19. The Dashboard says "Phase 6 (planned)" for automation, which is already built: `pages/DashboardPage.tsx:226`
- [x] ⚪ 20. The search box is visible but doesn't work. Hide it or build it.
- [x] ⚪ 21. The app loads as one 1.56 MB JavaScript file. Load pages only when needed, Analytics first.
- [ ] ⚪ 22. Add small unit tests for date and form logic. *Partly done:* the QA scripts now cover timezones, retries, crashes and the main forms, but there is no unit test setup yet.

---

## 🎨 UI (visual design)

All of these were measured or seen in the rendered app. All were fixed and checked again on the rendered pages.

### [x] 🟠 23. Status text is unreadable in the light theme
- **Problem:** contrast is only 1.20 to 1.64, and the accessibility minimum is 4.5.
- **Where:** `components/ui/badge.tsx:12-14`, `components/StatCard.tsx:20-22`, `components/publishing/PublishComposer.tsx:312`, `pages/AnalyticsPage.tsx:395`
- **Fix:** add separate light and dark colors for each status.

### [x] 🟠 24. The layout breaks down at the minimum window size
- **Problem:** two-column layouts need 1280px, but the window can shrink to 1200px. Pages then become much longer.
- **Where:** `pages/DashboardPage.tsx:85-200`, `pages/SchedulerPage.tsx:142`, `components/publishing/PublishComposer.tsx:196`
- **Fix:** start two columns at about 1160px and narrow the sidebar from 288px to 240px.

### [x] 🟠 25. Charts ignore the theme
- **Problem:** in dark mode, the date in the chart tooltip is almost white on white (1.10 contrast).
- **Where:** `pages/AnalyticsPage.tsx:233-260`
- **Fix:** use the app's theme colors for tooltips, axes and legends.

### [x] 🟡 26. Settings is hidden in the sidebar at 1200x760
- **Where:** `components/layout/Sidebar.tsx:70-78`
- **Fix:** move the "Production release" note to the Settings page and pin Settings at the bottom.

### [x] 🟡 27. Form fields are faint and inconsistent
- **Where:** `styles.css:23, 50`
- **Fix:** use stronger borders, set `color-scheme` for each theme, and share one Select, Textarea and Checkbox component.

### [x] 🟡 28. Every page has two titles
- **Where:** `components/layout/Topbar.tsx:34` and each page's `.page-title`
- **Fix:** keep one title, with the page's actions beside it.

### [x] 🟡 29. The Dashboard doesn't highlight what matters
- **Problem:** ten equal cards make failed posts look no more important than the video count. Empty lists show a warning triangle.
- **Where:** `pages/DashboardPage.tsx`, `components/EmptyState.tsx:17`
- **Fix:** put failed, needs action and scheduled first. Use neutral icons for empty lists.

### [x] ⚪ 30. Small visual defects
- [x] History shows a broken "�" character: `pages/HistoryPage.tsx:133`
- [x] Page pictures that fail to load show a broken-image icon: `pages/PagesPage.tsx:181`, `components/publishing/PublishComposer.tsx:217`. Show initials instead.

---

## 🧭 UX (how the app works for people)

Seen while using the app with demo data. See also 🔥 8, 🔥 31 and 🟡 15.

### [x] 🟠 32. A failed publish looks like a success
- **Problem:** "0 published, 1 failed" appears in a green banner about 600px above the visible area. The reminder to tick the confirmation box also appears there, so the button seems to do nothing.
- **Where:** `components/publishing/PublishComposer.tsx:114, 124, 134, 178`
- **Fix:** show results beside the button, in red or amber when something fails. Disable Publish until confirmed, and give Retry its own confirmation.

### [x] 🟠 33. Approvals don't show what you are approving
- **Problem:** the card doesn't show the Pages, media or caption. It appears only after Refresh, and the bell has no unread count.
- **Where:** `pages/AutomationPage.tsx:511`, `components/layout/Topbar.tsx:49`
- **Fix:** preview the content in the card, update it automatically and show a count on the bell.

### [x] 🟠 34. Automation hides why a run failed
- **Problem:** when one Page worked and one failed, the task showed only "failed" and "0 run(s)". The reason is buried in raw JSON.
- **Where:** `publishService.ts:453`, `pages/AutomationPage.tsx:553`
- **Fix:** show "1 of 2 published", with the reason, post link and Retry for each Page.

### [x] 🟡 35. Selecting Pages does nothing
- **Problem:** the app says the selection is shared with Reels, Posts, Stories and Scheduler, but they ignore it.
- **Where:** `pages/PagesPage.tsx:131`
- **Fix:** preselect those Pages, or remove the feature.

### [x] 🟡 36. Some controls are confusing
- [x] Scheduler "Edit" fills a form far above without scrolling to it: `pages/SchedulerPage.tsx:79`
- [x] Finished tasks still offer Start, Pause, Resume and Stop: `pages/AutomationPage.tsx`
- [x] Messages say "Task pauseed" and "Task stoped": `pages/AutomationPage.tsx:258`

---

## 🗄️ Database

- [x] 🟠 37. An update interrupted halfway left the app unable to start. Updates now run fully or not at all: `src/main/migrations.ts`
- [x] 🟠 38. Deleting media quietly changed scheduled posts that used it. It is now blocked, with an explanation.
- [x] 🟡 39. Deleting an account also erased its publishing history, but the warning mentioned only Page records. The warning now says so.
- [x] 🟡 40. Editing a post was saved in several steps, so a crash could leave it half changed.
- [x] 🟡 41. A full database backup was made at every launch. It is now made only before a database update.
- [x] ⚪ 42. Missing indexes added: `prisma/migrations/20261226120000_phase9_indexes`
- [ ] ⚪ 43. The audit log is never cleaned up, and analytics reads all matching rows. Neither matters until there is a lot of data.

---

## 🔍 Found while fixing

- [x] 🔥 44. Retry could post again to Pages that had already succeeded.
- [x] 🟠 45. When Facebook's answer was lost, the post was marked "failed" even if it was live. It now says "Check on Facebook" and asks you.
- [x] 🟠 46. Encrypted Page tokens were sent to the screen code, which never needed them.
- [x] 🟠 47. The automation Reject button and the browser tab Rename button did nothing in the installed app.
- [x] 🟠 48. A recurring task never ran again after one run was rejected.
- [x] 🟡 49. The Scheduler showed only the oldest 500 posts, and showed local time next to another timezone's name.
- [x] 🟡 50. The default timezone setting was ignored.
- [x] 🟡 51. Recurring tasks slowly drifted later than their set time.

---

## Before using real Facebook accounts

- [x] Fix every 🔥 and 🟠 item
- [x] Run the project's QA scripts
- [ ] Build the installer and run its two checks (`qa:phase9`, `qa:phase9:install`)
- [ ] Create a Meta developer app and get its permissions approved
- [ ] Test on a Page made only for testing
- [ ] Check that Page Insights numbers appear. The metric names could not be confirmed without real Facebook.
