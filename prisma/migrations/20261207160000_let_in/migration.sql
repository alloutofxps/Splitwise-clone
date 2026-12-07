-- A record of each sign-in code made on the server for someone who had lost
-- every way back in (SIGN-IN-PLAN.md decision 3, LET-IN.md). A new table:
-- nothing existing changes.

-- CreateTable
CREATE TABLE "LetIn" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "personId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "deviceLinkId" TEXT NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    "usedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LetIn_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "LetIn_deviceLinkId_key" ON "LetIn"("deviceLinkId");

-- CreateIndex
CREATE INDEX "LetIn_personId_idx" ON "LetIn"("personId");

