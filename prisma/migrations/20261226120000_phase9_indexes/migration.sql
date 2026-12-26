-- CreateIndex
CREATE INDEX "MediaFile_checksum_idx" ON "MediaFile"("checksum");

-- CreateIndex
CREATE INDEX "PublishingHistory_mediaId_idx" ON "PublishingHistory"("mediaId");

-- CreateIndex
CREATE INDEX "PublishingHistory_pageId_publishedAt_idx" ON "PublishingHistory"("pageId", "publishedAt");

-- CreateIndex
CREATE INDEX "AutomationTaskExecution_publishJobId_idx" ON "AutomationTaskExecution"("publishJobId");
