import { z } from "zod";
import { json, readBody, route } from "@/lib/api";
import { ValidationError, checkRecoveryKey, requireSession } from "@/lib/identity";
import { RECOVERY_ATTEMPT, limitByAccount } from "@/server/rate-limit";

const checkSchema = z.object({
  recoveryKey: z.string().trim().min(1, "Paste your recovery key, or choose the file you saved.").max(500),
});

/**
 * "Check key", in You: is the key someone saved still the one that opens
 * their account?
 *
 * Only ever about the signed-in person's own key, and it never says whose key
 * a wrong one is. A match is kept (`Credential.checkedAt`), because a key that
 * has been typed back in is the only kind Divvy can vouch for: the server holds
 * a hash, so "I've saved it" is a promise, and this is the proof. Limited per
 * account like every other key attempt.
 */
export const POST = route(async (request: Request) => {
  const session = await requireSession();
  limitByAccount(session.person.id, "recovery-check", RECOVERY_ATTEMPT);

  const body = await readBody(request, checkSchema);
  if (!body?.recoveryKey) throw new ValidationError("Paste your recovery key, or choose the file you saved.");

  const checkedAt = await checkRecoveryKey(session.person.id, body.recoveryKey);
  if (!checkedAt) {
    throw new ValidationError(
      "That isn’t this account’s recovery key. If you’ve made a new key since saving it, only the newest one works.",
    );
  }
  return json({ checkedAt: checkedAt.toISOString() });
});
