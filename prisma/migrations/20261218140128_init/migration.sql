-- CreateTable
CREATE TABLE "FacebookAccount" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "accountName" TEXT NOT NULL,
    "metaUserId" TEXT,
    "encryptedAccessToken" TEXT,
    "tokenExpiresAt" DATETIME,
    "scopes" TEXT,
    "connectionStatus" TEXT NOT NULL DEFAULT 'disconnected',
    "lastSyncedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "FacebookPage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "accountId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "pageName" TEXT NOT NULL,
    "category" TEXT,
    "profilePictureUrl" TEXT,
    "encryptedPageToken" TEXT,
    "connectionStatus" TEXT NOT NULL DEFAULT 'disconnected',
    "tasksCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "FacebookPage_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "FacebookAccount" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BrowserSession" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "accountId" TEXT,
    "sessionName" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'idle',
    "groupName" TEXT,
    "profilePath" TEXT,
    "lastUrl" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "BrowserSession_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "FacebookAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BrowserTab" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "tabName" TEXT NOT NULL,
    "url" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "pageRef" TEXT,
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "BrowserTab_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "BrowserSession" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MediaFolder" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "parentFolderId" TEXT,
    "folderName" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'library',
    "accountId" TEXT,
    "pageRefId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MediaFolder_parentFolderId_fkey" FOREIGN KEY ("parentFolderId") REFERENCES "MediaFolder" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MediaFile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "folderId" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "mediaType" TEXT NOT NULL,
    "mimeType" TEXT,
    "fileSize" INTEGER NOT NULL,
    "duration" REAL,
    "width" INTEGER,
    "height" INTEGER,
    "tags" TEXT,
    "description" TEXT,
    "publishingStatus" TEXT NOT NULL DEFAULT 'ready',
    "checksum" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MediaFile_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "MediaFolder" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ScheduledPost" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "pageId" TEXT NOT NULL,
    "mediaId" TEXT,
    "contentType" TEXT NOT NULL,
    "caption" TEXT,
    "hashtags" TEXT,
    "scheduledAt" DATETIME NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Phnom_Penh',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ScheduledPost_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "FacebookPage" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ScheduledPost_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "MediaFile" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PublishingHistory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "pageId" TEXT NOT NULL,
    "mediaId" TEXT,
    "postId" TEXT,
    "postUrl" TEXT,
    "contentType" TEXT NOT NULL,
    "caption" TEXT,
    "publishedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL,
    "errorMessage" TEXT,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PublishingHistory_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "FacebookPage" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PublishingHistory_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "MediaFile" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AutomationTask" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "taskType" TEXT NOT NULL,
    "targetPageId" TEXT,
    "scheduledPostId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "payload" TEXT,
    "scheduledAt" DATETIME,
    "executedAt" DATETIME,
    "errorMessage" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AutomationTask_targetPageId_fkey" FOREIGN KEY ("targetPageId") REFERENCES "FacebookPage" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "AutomationTask_scheduledPostId_fkey" FOREIGN KEY ("scheduledPostId") REFERENCES "ScheduledPost" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "accountId" TEXT,
    "level" TEXT NOT NULL DEFAULT 'info',
    "action" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "metadata" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AuditLog_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "FacebookAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AppSetting" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "value" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "FacebookAccount_metaUserId_key" ON "FacebookAccount"("metaUserId");

-- CreateIndex
CREATE INDEX "FacebookAccount_connectionStatus_idx" ON "FacebookAccount"("connectionStatus");

-- CreateIndex
CREATE INDEX "FacebookPage_accountId_idx" ON "FacebookPage"("accountId");

-- CreateIndex
CREATE INDEX "FacebookPage_connectionStatus_idx" ON "FacebookPage"("connectionStatus");

-- CreateIndex
CREATE UNIQUE INDEX "FacebookPage_accountId_pageId_key" ON "FacebookPage"("accountId", "pageId");

-- CreateIndex
CREATE INDEX "BrowserSession_accountId_idx" ON "BrowserSession"("accountId");

-- CreateIndex
CREATE INDEX "BrowserSession_status_idx" ON "BrowserSession"("status");

-- CreateIndex
CREATE INDEX "BrowserTab_sessionId_idx" ON "BrowserTab"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "MediaFolder_path_key" ON "MediaFolder"("path");

-- CreateIndex
CREATE INDEX "MediaFolder_parentFolderId_idx" ON "MediaFolder"("parentFolderId");

-- CreateIndex
CREATE INDEX "MediaFolder_scope_idx" ON "MediaFolder"("scope");

-- CreateIndex
CREATE UNIQUE INDEX "MediaFile_filePath_key" ON "MediaFile"("filePath");

-- CreateIndex
CREATE INDEX "MediaFile_folderId_idx" ON "MediaFile"("folderId");

-- CreateIndex
CREATE INDEX "MediaFile_mediaType_idx" ON "MediaFile"("mediaType");

-- CreateIndex
CREATE INDEX "MediaFile_publishingStatus_idx" ON "MediaFile"("publishingStatus");

-- CreateIndex
CREATE INDEX "ScheduledPost_pageId_idx" ON "ScheduledPost"("pageId");

-- CreateIndex
CREATE INDEX "ScheduledPost_status_idx" ON "ScheduledPost"("status");

-- CreateIndex
CREATE INDEX "ScheduledPost_scheduledAt_idx" ON "ScheduledPost"("scheduledAt");

-- CreateIndex
CREATE INDEX "PublishingHistory_pageId_idx" ON "PublishingHistory"("pageId");

-- CreateIndex
CREATE INDEX "PublishingHistory_publishedAt_idx" ON "PublishingHistory"("publishedAt");

-- CreateIndex
CREATE INDEX "PublishingHistory_status_idx" ON "PublishingHistory"("status");

-- CreateIndex
CREATE UNIQUE INDEX "AutomationTask_scheduledPostId_key" ON "AutomationTask"("scheduledPostId");

-- CreateIndex
CREATE INDEX "AutomationTask_status_idx" ON "AutomationTask"("status");

-- CreateIndex
CREATE INDEX "AutomationTask_scheduledAt_idx" ON "AutomationTask"("scheduledAt");

-- CreateIndex
CREATE INDEX "AutomationTask_taskType_idx" ON "AutomationTask"("taskType");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_action_idx" ON "AuditLog"("action");
