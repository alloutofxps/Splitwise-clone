import { z } from "zod";
import { json, readBody, route } from "@/lib/api";
import { requireSession } from "@/lib/identity";
import { formatHelpCode } from "@/lib/invite-code";
import { CODE_LASTS, makeHelpCode, requireFriendsHelp } from "@/server/help";
import { limitByAccount, WRITE } from "@/server/rate-limit";

const schema = z.object({ personId: z.string().min(1).max(60) });

/** "Help Sam get back in": a code for the signed-in person to read out to Sam. */
export const POST = route(async (request: Request) => {
  const session = await requireSession();
  requireFriendsHelp();
  limitByAccount(session.person.id, "help-code", WRITE);
  const { personId } = await readBody(request, schema);
  const { code } = await makeHelpCode(session.person.id, personId);
  return json({ code: formatHelpCode(code), expiresInSeconds: CODE_LASTS / 1000 }, { status: 201 });
});
