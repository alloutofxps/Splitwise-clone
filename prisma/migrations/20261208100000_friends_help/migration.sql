-- Friends helping someone back in (FRIENDS-PLAN.md). Two new tables and two
-- empty columns: nothing existing changes.

-- AlterTable
ALTER TABLE "Membership" ADD COLUMN "presentSince" DATETIME;

-- AlterTable
ALTER TABLE "Person" ADD COLUMN "twoHelpersUntil" DATETIME;

-- CreateTable
CREATE TABLE "HelpCode" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "personId" TEXT NOT NULL,
    "helperId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    "usedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "HelpCode_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "HelpCode_helperId_fkey" FOREIGN KEY ("helperId") REFERENCES "Person" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "HelpRequest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "personId" TEXT NOT NULL,
    "secretHash" TEXT NOT NULL,
    "firstHelperId" TEXT NOT NULL,
    "secondHelperId" TEXT,
    "readyAt" DATETIME,
    "expiresAt" DATETIME NOT NULL,
    "stoppedAt" DATETIME,
    "doneAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "HelpRequest_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "HelpRequest_firstHelperId_fkey" FOREIGN KEY ("firstHelperId") REFERENCES "Person" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "HelpRequest_secondHelperId_fkey" FOREIGN KEY ("secondHelperId") REFERENCES "Person" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "HelpCode_codeHash_key" ON "HelpCode"("codeHash");

-- CreateIndex
CREATE INDEX "HelpCode_personId_idx" ON "HelpCode"("personId");

-- CreateIndex
CREATE INDEX "HelpCode_helperId_idx" ON "HelpCode"("helperId");

-- CreateIndex
CREATE INDEX "HelpCode_expiresAt_idx" ON "HelpCode"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "HelpRequest_secretHash_key" ON "HelpRequest"("secretHash");

-- CreateIndex
CREATE INDEX "HelpRequest_personId_idx" ON "HelpRequest"("personId");

-- CreateIndex
CREATE INDEX "HelpRequest_firstHelperId_idx" ON "HelpRequest"("firstHelperId");

-- CreateIndex
CREATE INDEX "HelpRequest_secondHelperId_idx" ON "HelpRequest"("secondHelperId");

