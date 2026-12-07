-- When each person last opened "What's new" in You (SIGN-IN-PLAN.md, phase
-- 5), so an item read on one phone is read on all of them. One new column
-- that may be empty: nothing existing changes.

-- AlterTable
ALTER TABLE "Person" ADD COLUMN "whatsNewSeenAt" DATETIME;
