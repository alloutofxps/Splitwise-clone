-- When each recovery key was last shown to work, by "Check my key" or by
-- signing in with it (SIGN-IN-PLAN.md, phase 1). One new column that may be
-- empty: nothing existing changes.

-- AlterTable
ALTER TABLE "Credential" ADD COLUMN "checkedAt" DATETIME;
