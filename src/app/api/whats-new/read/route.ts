import { json, route } from "@/lib/api";
import { requireSession } from "@/lib/identity";
import { prisma } from "@/lib/db";

/**
 * Marks everything in "What's new" as read, up to now: called when it's
 * opened in You. Kept on the server, so the dot goes on every device.
 */
export const POST = route(async () => {
  const session = await requireSession();
  const seenAt = new Date();
  await prisma.person.update({
    where: { id: session.person.id },
    data: { whatsNewSeenAt: seenAt },
  });
  return json({ whatsNewSeenAt: seenAt.toISOString() });
});
