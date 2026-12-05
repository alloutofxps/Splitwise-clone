import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { z } from "zod";
import { json, readBody, route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { ValidationError, requireSession } from "@/lib/identity";
import { verifyPasskey } from "@/server/passkey";
import { RECOVERY_ATTEMPT, limitByAccount } from "@/server/rate-limit";

const checkSchema = z.object({
  response: z.custom<AuthenticationResponseJSON>(
    (value) => typeof value === "object" && value !== null && typeof (value as { id?: unknown }).id === "string",
    "Expected an authentication response.",
  ),
});

/**
 * Asks one of your passkeys whether it's backed up, without signing anything in.
 *
 * The phone says so every time a passkey is used, but nobody uses one on a phone
 * that's already signed in, and passkeys made before Divvy recorded it don't
 * know yet. "Check if it's backed up" in Your devices asks here. The check is
 * the same as signing in (`verifyPasskey`, which stores what the phone reports,
 * with a challenge from `GET /api/identity/passkeys/auth`), and only answers for
 * the signed-in person's own passkey.
 */
export const POST = route(async (request: Request) => {
  const session = await requireSession();
  limitByAccount(session.person.id, "passkey-check", RECOVERY_ATTEMPT);

  const body = await readBody(request, checkSchema);
  if (!body?.response) throw new ValidationError("Expected an authentication response.");

  const owner = await verifyPasskey(body.response);
  if (owner.id !== session.person.id) {
    throw new ValidationError("That passkey belongs to a different account.");
  }

  const credential = await prisma.credential.findUnique({
    where: { externalId: body.response.id },
    select: { backedUp: true },
  });
  return json({ backedUp: credential?.backedUp ?? null });
});
