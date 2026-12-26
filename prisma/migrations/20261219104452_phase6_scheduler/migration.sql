-- AlterTable
ALTER TABLE "PublishJob" ADD COLUMN "timezone" TEXT NOT NULL DEFAULT 'Asia/Phnom_Penh';
ALTER TABLE "PublishJob" ADD COLUMN "lockedAt" DATETIME;
ALTER TABLE "PublishJob" ADD COLUMN "scheduleAttemptCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "PublishJob" ADD COLUMN "lastSchedulerError" TEXT;
ALTER TABLE "PublishJob" ADD COLUMN "scheduledBy" TEXT NOT NULL DEFAULT 'user';

-- RedefineIndex (SQLite: create indexes)
CREATE INDEX "PublishJob_scheduledAt_idx" ON "PublishJob"("scheduledAt");
CREATE INDEX "PublishJob_lockedAt_idx" ON "PublishJob"("lockedAt");
