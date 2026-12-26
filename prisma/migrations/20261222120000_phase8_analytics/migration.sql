-- CreateTable
CREATE TABLE "PageInsightSnapshot" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "accountId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "rangePreset" TEXT NOT NULL DEFAULT '',
    "sinceDate" TEXT NOT NULL DEFAULT '',
    "untilDate" TEXT NOT NULL DEFAULT '',
    "value" REAL,
    "valueJson" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ok',
    "source" TEXT NOT NULL DEFAULT 'meta_insights',
    "note" TEXT,
    "syncedAt" DATETIME,
    "fetchedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "PageInsightSnapshot_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "FacebookAccount" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PageInsightSnapshot_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "FacebookPage" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AnalyticsSyncState" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "scopeType" TEXT NOT NULL,
    "scopeId" TEXT NOT NULL DEFAULT '',
    "rangePreset" TEXT NOT NULL DEFAULT '',
    "sinceDate" TEXT NOT NULL DEFAULT '',
    "untilDate" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'never',
    "lastSyncedAt" DATETIME,
    "lastError" TEXT,
    "metadata" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE INDEX "PageInsightSnapshot_accountId_idx" ON "PageInsightSnapshot"("accountId");

-- CreateIndex
CREATE INDEX "PageInsightSnapshot_pageId_idx" ON "PageInsightSnapshot"("pageId");

-- CreateIndex
CREATE INDEX "PageInsightSnapshot_metric_idx" ON "PageInsightSnapshot"("metric");

-- CreateIndex
CREATE INDEX "PageInsightSnapshot_period_idx" ON "PageInsightSnapshot"("period");

-- CreateIndex
CREATE INDEX "PageInsightSnapshot_sinceDate_untilDate_idx" ON "PageInsightSnapshot"("sinceDate", "untilDate");

-- CreateIndex
CREATE INDEX "PageInsightSnapshot_status_idx" ON "PageInsightSnapshot"("status");

-- CreateIndex
CREATE INDEX "PageInsightSnapshot_syncedAt_idx" ON "PageInsightSnapshot"("syncedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PageInsightSnapshot_pageId_metric_period_sinceDate_untilDate_rangePreset_key" ON "PageInsightSnapshot"("pageId", "metric", "period", "sinceDate", "untilDate", "rangePreset");

-- CreateIndex
CREATE UNIQUE INDEX "AnalyticsSyncState_scopeType_scopeId_rangePreset_sinceDate_untilDate_key" ON "AnalyticsSyncState"("scopeType", "scopeId", "rangePreset", "sinceDate", "untilDate");

-- CreateIndex
CREATE INDEX "AnalyticsSyncState_status_idx" ON "AnalyticsSyncState"("status");

-- CreateIndex
CREATE INDEX "AnalyticsSyncState_lastSyncedAt_idx" ON "AnalyticsSyncState"("lastSyncedAt");
