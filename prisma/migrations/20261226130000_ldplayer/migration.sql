-- CreateTable
CREATE TABLE "LdEmulator" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "index" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'offline',
    "accountId" TEXT,
    "ldPlayerPath" TEXT,
    "adbPort" INTEGER,
    "lastSeenAt" DATETIME,
    "lastError" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "LdEmulator_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "FacebookAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "LdPostJob" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "emulatorId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "mediaId" TEXT,
    "mediaUrl" TEXT,
    "caption" TEXT,
    "hashtags" TEXT,
    "scheduledAt" DATETIME,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "postMethod" TEXT NOT NULL DEFAULT 'screen_tap',
    "lastError" TEXT,
    "postedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "LdPostJob_emulatorId_fkey" FOREIGN KEY ("emulatorId") REFERENCES "LdEmulator" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "LdPostJob_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "FacebookPage" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "LdPostJob_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "MediaFile" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "LdEmulator_index_key" ON "LdEmulator"("index");

-- CreateIndex
CREATE INDEX "LdEmulator_status_idx" ON "LdEmulator"("status");

-- CreateIndex
CREATE INDEX "LdEmulator_accountId_idx" ON "LdEmulator"("accountId");

-- CreateIndex
CREATE INDEX "LdPostJob_emulatorId_idx" ON "LdPostJob"("emulatorId");

-- CreateIndex
CREATE INDEX "LdPostJob_pageId_idx" ON "LdPostJob"("pageId");

-- CreateIndex
CREATE INDEX "LdPostJob_status_idx" ON "LdPostJob"("status");

-- CreateIndex
CREATE INDEX "LdPostJob_scheduledAt_idx" ON "LdPostJob"("scheduledAt");
