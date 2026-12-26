/*
  Phase 7 extends the existing AutomationTask table. Legacy rows are preserved,
  receive a default task name, and are normalized to the Phase 7 status values.
*/
-- CreateTable
CREATE TABLE "AutomationTaskPage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "taskId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "AutomationTaskPage_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "AutomationTask" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AutomationTaskPage_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "FacebookPage" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AutomationTaskExecution" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "taskId" TEXT NOT NULL,
    "publishJobId" TEXT,
    "dedupeKey" TEXT,
    "scheduledFor" DATETIME NOT NULL,
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "startedAt" DATETIME,
    "completedAt" DATETIME,
    "result" TEXT,
    "error" TEXT,
    "approvalStatus" TEXT,
    "approvedBy" TEXT,
    "approvedAt" DATETIME,
    "rejectedReason" TEXT,
    "accountId" TEXT,
    "pageId" TEXT,
    "contentType" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AutomationTaskExecution_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "AutomationTask" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AutomationTaskExecution_publishJobId_fkey" FOREIGN KEY ("publishJobId") REFERENCES "PublishJob" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AutomationNotification" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'unread',
    "dedupeKey" TEXT NOT NULL,
    "taskId" TEXT,
    "executionId" TEXT,
    "publishJobId" TEXT,
    "metadata" TEXT,
    "readAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AutomationNotification_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "AutomationTask" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "AutomationNotification_executionId_fkey" FOREIGN KEY ("executionId") REFERENCES "AutomationTaskExecution" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "AutomationNotification_publishJobId_fkey" FOREIGN KEY ("publishJobId") REFERENCES "PublishJob" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_AutomationTask" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL DEFAULT 'Legacy automation task',
    "description" TEXT,
    "taskType" TEXT NOT NULL,
    "contentType" TEXT NOT NULL DEFAULT 'picture',
    "accountId" TEXT,
    "targetPageId" TEXT,
    "scheduledPostId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "payload" TEXT,
    "scheduleType" TEXT NOT NULL DEFAULT 'one_time',
    "recurrence" TEXT,
    "intervalMinutes" INTEGER,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Phnom_Penh',
    "scheduledAt" DATETIME,
    "nextRunAt" DATETIME,
    "startAt" DATETIME,
    "endAt" DATETIME,
    "maxExecutions" INTEGER,
    "executedCount" INTEGER NOT NULL DEFAULT 0,
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "retryDelayMinutes" INTEGER NOT NULL DEFAULT 5,
    "requiresApproval" BOOLEAN NOT NULL DEFAULT false,
    "mediaSelection" TEXT NOT NULL DEFAULT 'manual',
    "mediaFolderId" TEXT,
    "mediaIds" TEXT,
    "caption" TEXT,
    "hashtags" TEXT,
    "dedupeKey" TEXT,
    "lastRunAt" DATETIME,
    "lastResult" TEXT,
    "lastError" TEXT,
    "lockedAt" DATETIME,
    "executedAt" DATETIME,
    "errorMessage" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AutomationTask_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "FacebookAccount" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AutomationTask_targetPageId_fkey" FOREIGN KEY ("targetPageId") REFERENCES "FacebookPage" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "AutomationTask_scheduledPostId_fkey" FOREIGN KEY ("scheduledPostId") REFERENCES "ScheduledPost" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_AutomationTask" ("createdAt", "errorMessage", "executedAt", "id", "payload", "scheduledAt", "scheduledPostId", "status", "targetPageId", "taskType", "updatedAt") SELECT "createdAt", "errorMessage", "executedAt", "id", "payload", "scheduledAt", "scheduledPostId", "status", "targetPageId", "taskType", "updatedAt" FROM "AutomationTask";
DROP TABLE "AutomationTask";
ALTER TABLE "new_AutomationTask" RENAME TO "AutomationTask";
UPDATE "AutomationTask" SET "status" = CASE
  WHEN "status" IN ('pending', 'processing', 'waiting_for_user_action') THEN 'active'
  WHEN "status" = 'cancelled' THEN 'stopped'
  WHEN "status" NOT IN ('active', 'paused', 'pending_approval', 'completed', 'failed', 'stopped') THEN 'active'
  ELSE "status"
END;
CREATE UNIQUE INDEX "AutomationTask_scheduledPostId_key" ON "AutomationTask"("scheduledPostId");
CREATE INDEX "AutomationTask_status_idx" ON "AutomationTask"("status");
CREATE INDEX "AutomationTask_scheduledAt_idx" ON "AutomationTask"("scheduledAt");
CREATE INDEX "AutomationTask_nextRunAt_idx" ON "AutomationTask"("nextRunAt");
CREATE INDEX "AutomationTask_taskType_idx" ON "AutomationTask"("taskType");
CREATE INDEX "AutomationTask_accountId_idx" ON "AutomationTask"("accountId");
CREATE INDEX "AutomationTask_dedupeKey_idx" ON "AutomationTask"("dedupeKey");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "AutomationTaskPage_taskId_idx" ON "AutomationTaskPage"("taskId");

-- CreateIndex
CREATE INDEX "AutomationTaskPage_pageId_idx" ON "AutomationTaskPage"("pageId");

-- CreateIndex
CREATE UNIQUE INDEX "AutomationTaskPage_taskId_pageId_key" ON "AutomationTaskPage"("taskId", "pageId");

-- CreateIndex
CREATE UNIQUE INDEX "AutomationTaskExecution_dedupeKey_key" ON "AutomationTaskExecution"("dedupeKey");

-- CreateIndex
CREATE INDEX "AutomationTaskExecution_taskId_idx" ON "AutomationTaskExecution"("taskId");

-- CreateIndex
CREATE INDEX "AutomationTaskExecution_status_idx" ON "AutomationTaskExecution"("status");

-- CreateIndex
CREATE INDEX "AutomationTaskExecution_scheduledFor_idx" ON "AutomationTaskExecution"("scheduledFor");

-- CreateIndex
CREATE INDEX "AutomationTaskExecution_pageId_idx" ON "AutomationTaskExecution"("pageId");

-- CreateIndex
CREATE INDEX "AutomationTaskExecution_accountId_idx" ON "AutomationTaskExecution"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "AutomationNotification_dedupeKey_key" ON "AutomationNotification"("dedupeKey");

-- CreateIndex
CREATE INDEX "AutomationNotification_status_idx" ON "AutomationNotification"("status");

-- CreateIndex
CREATE INDEX "AutomationNotification_createdAt_idx" ON "AutomationNotification"("createdAt");

-- CreateIndex
CREATE INDEX "AutomationNotification_taskId_idx" ON "AutomationNotification"("taskId");
