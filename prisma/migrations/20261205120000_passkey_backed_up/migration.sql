-- Whether each passkey is backed up to the person's Apple or Google account,
-- as the phone reports it (SIGN-IN-PLAN.md, phase 1). Two new columns that may
-- be empty: nothing existing changes, and passkeys made before this fill in
-- the next time they're used.

-- AlterTable
ALTER TABLE "Credential" ADD COLUMN "backedUp" BOOLEAN;
ALTER TABLE "Credential" ADD COLUMN "deviceType" TEXT;
