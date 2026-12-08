import { after } from "next/server";
import { z } from "zod";
import { json, readBody, route } from "@/lib/api";
import { prisma } from "@/lib/db";
import { describeDevice, startSession } from "@/lib/identity";
import { claimHelp, requireFriendsHelp } from "@/server/help";
import { meDto } from "@/server/me";
import { messageForHelpers, notifyAboutHelp, notifyNewDevice } from "@/server/push";
import { limitByAddress } from "@/server/rate-limit";

const schema = z.object({ secret: z.string().min(1).max(100) });

/** Signs the new phone in once the wait is over. */
export const POST = route(async (request: Request) => {
  requireFriendsHelp();
  limitByAddress(request, "help-claim", { limit: 20, windowSeconds: 60 * 10 });
  const { secret } = await readBody(request, schema);
  const { requestId, person, helperIds } = await claimHelp(secret);

  const label = describeDevice(request.headers.get("user-agent"));
  const sessionId = await startSession(person.id, label);
  after(async () => {
    await notifyNewDevice(person.id, sessionId, label).catch(() => 0);
    await notifyAboutHelp(helperIds, messageForHelpers(requestId, person.displayName, "done")).catch(() => 0);
  });
  await prisma.person.update({ where: { id: person.id }, data: { lastSeenAt: new Date() } });

  return json({ me: await meDto(person) });
});
