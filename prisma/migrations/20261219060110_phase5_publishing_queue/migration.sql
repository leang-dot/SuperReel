-- CreateTable
CREATE TABLE "PublishJob" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "accountId" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "caption" TEXT,
    "hashtags" TEXT,
    "status" TEXT NOT NULL DEFAULT 'Draft',
    "scheduledAt" DATETIME,
    "publishAttemptedAt" DATETIME,
    "completedAt" DATETIME,
    "lastError" TEXT,
    "dedupeKey" TEXT,
    "createdBy" TEXT NOT NULL DEFAULT 'user',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "PublishJob_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "FacebookAccount" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PublishJobMedia" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "jobId" TEXT NOT NULL,
    "mediaId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "PublishJobMedia_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "PublishJob" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PublishJobMedia_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "MediaFile" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PublishJobItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "jobId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Draft',
    "platformPostId" TEXT,
    "postUrl" TEXT,
    "errorMessage" TEXT,
    "errorCode" TEXT,
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "lastAttemptAt" DATETIME,
    "publishedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "PublishJobItem_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "PublishJob" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PublishJobItem_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "FacebookPage" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_PublishingHistory" (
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
    "jobItemId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PublishingHistory_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "FacebookPage" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PublishingHistory_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "MediaFile" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "PublishingHistory_jobItemId_fkey" FOREIGN KEY ("jobItemId") REFERENCES "PublishJobItem" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_PublishingHistory" ("caption", "contentType", "createdAt", "errorMessage", "id", "mediaId", "pageId", "postId", "postUrl", "publishedAt", "source", "status") SELECT "caption", "contentType", "createdAt", "errorMessage", "id", "mediaId", "pageId", "postId", "postUrl", "publishedAt", "source", "status" FROM "PublishingHistory";
DROP TABLE "PublishingHistory";
ALTER TABLE "new_PublishingHistory" RENAME TO "PublishingHistory";
CREATE INDEX "PublishingHistory_pageId_idx" ON "PublishingHistory"("pageId");
CREATE INDEX "PublishingHistory_publishedAt_idx" ON "PublishingHistory"("publishedAt");
CREATE INDEX "PublishingHistory_status_idx" ON "PublishingHistory"("status");
CREATE INDEX "PublishingHistory_jobItemId_idx" ON "PublishingHistory"("jobItemId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "PublishJob_accountId_idx" ON "PublishJob"("accountId");

-- CreateIndex
CREATE INDEX "PublishJob_status_idx" ON "PublishJob"("status");

-- CreateIndex
CREATE INDEX "PublishJob_contentType_idx" ON "PublishJob"("contentType");

-- CreateIndex
CREATE INDEX "PublishJob_createdAt_idx" ON "PublishJob"("createdAt");

-- CreateIndex
CREATE INDEX "PublishJob_dedupeKey_idx" ON "PublishJob"("dedupeKey");

-- CreateIndex
CREATE INDEX "PublishJobMedia_jobId_idx" ON "PublishJobMedia"("jobId");

-- CreateIndex
CREATE INDEX "PublishJobMedia_mediaId_idx" ON "PublishJobMedia"("mediaId");

-- CreateIndex
CREATE UNIQUE INDEX "PublishJobMedia_jobId_mediaId_key" ON "PublishJobMedia"("jobId", "mediaId");

-- CreateIndex
CREATE INDEX "PublishJobItem_jobId_idx" ON "PublishJobItem"("jobId");

-- CreateIndex
CREATE INDEX "PublishJobItem_pageId_idx" ON "PublishJobItem"("pageId");

-- CreateIndex
CREATE INDEX "PublishJobItem_status_idx" ON "PublishJobItem"("status");

-- CreateIndex
CREATE UNIQUE INDEX "PublishJobItem_jobId_pageId_key" ON "PublishJobItem"("jobId", "pageId");
