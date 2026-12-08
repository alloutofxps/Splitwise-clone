import { after } from "next/server";
import { z } from "zod";
import { json, readBody, route } from "@/lib/api";
import { requireFriendsHelp, typeHelpCode } from "@/server/help";
import { messageForHelp, notifyAboutHelp } from "@/server/push";
import { limitByAddress } from "@/server/rate-limit";

const schema = z.object({
  code: z.string().trim().min(4, "Enter the code they read you.").max(200),
  /** From the first code, when this is the second. */
  secret: z.string().max(100).optional(),
});

/**
 * A friend's code, typed into the phone that wants to get in. Nobody is signed
 * in here. Limited like typing a sign-in code.
 */
export const POST = route(async (request: Request) => {
  requireFriendsHelp();
  limitByAddress(request, "help-code-typed", { limit: 20, windowSeconds: 60 * 10 });
  const input = await readBody(request, schema);
  const { state, secret, requestId, personId } = await typeHelpCode(input.code, input.secret);
  // The account's own devices can still say no.
  after(() => notifyAboutHelp([personId], messageForHelp(requestId, state)).catch(() => 0));
  return json({ state, secret }, { status: 201 });
});
