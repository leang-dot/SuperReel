-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_BrowserTab" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "tabName" TEXT NOT NULL,
    "url" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "active" BOOLEAN NOT NULL DEFAULT false,
    "pageRef" TEXT,
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "BrowserTab_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "BrowserSession" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_BrowserTab" ("createdAt", "id", "order", "pageRef", "sessionId", "status", "tabName", "updatedAt", "url") SELECT "createdAt", "id", "order", "pageRef", "sessionId", "status", "tabName", "updatedAt", "url" FROM "BrowserTab";
DROP TABLE "BrowserTab";
ALTER TABLE "new_BrowserTab" RENAME TO "BrowserTab";
CREATE INDEX "BrowserTab_sessionId_idx" ON "BrowserTab"("sessionId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
