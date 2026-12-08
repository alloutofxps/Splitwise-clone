import { z } from "zod";
import { json, readBody, route } from "@/lib/api";
import { helpState, requireFriendsHelp } from "@/server/help";
import { limitByAddress } from "@/server/rate-limit";

const schema = z.object({ secret: z.string().min(1).max(100) });

/**
 * How the new phone's request is going. A POST so the secret is never in an
 * address, where logs keep it.
 */
export const POST = route(async (request: Request) => {
  requireFriendsHelp();
  limitByAddress(request, "help-state", { limit: 120, windowSeconds: 60 * 10 });
  const { secret } = await readBody(request, schema);
  return json({ state: await helpState(secret) });
});
