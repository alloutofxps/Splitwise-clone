import { after } from "next/server";
import { json, route } from "@/lib/api";
import { requireSession } from "@/lib/identity";
import { requireFriendsHelp, stopHelp } from "@/server/help";
import { messageForHelpers, notifyAboutHelp } from "@/server/push";

/** "Stop it": someone is getting into the signed-in person's account, and it isn't them. */
export const POST = route(async () => {
  const session = await requireSession();
  requireFriendsHelp();
  const stopped = await stopHelp(session.person.id);
  if (stopped) {
    const message = messageForHelpers(stopped.requestId, session.person.displayName, "stopped");
    after(() => notifyAboutHelp(stopped.helperIds, message).catch(() => 0));
  }
  return json({ stopped: stopped !== null });
});
