import { json, route } from "@/lib/api";
import { ForbiddenError, requireSession } from "@/lib/identity";
import { prisma } from "@/lib/db";
import { requireGroupAccess } from "@/server/access";
import { othersNeedTwoHelpers } from "@/server/help";
import { groupBalanceSheet } from "@/server/read";
import { recordActivity } from "@/server/write";

type Params = { params: Promise<{ id: string; personId: string }> };

/**
 * Removes somebody from a group.
 *
 * Refused while they still have a balance, because removing them would delete
 * the only record that the debt exists. The UI offers to settle them up first.
 *
 * A member who has expenses but nets to zero is marked as left rather than
 * deleted, so historical expenses keep rendering their name.
 */
export const DELETE = route(async (_request: Request, { params }: Params) => {
  const { id, personId } = await params;
  const session = await requireSession();
  const { group, isOwner } = await requireGroupAccess(id, session.person.id);

  const target = await prisma.person.findUnique({ where: { id: personId } });
  if (!target) return json({ ok: true });

  // You can always remove yourself; removing anybody else is the owner's call,
  // except for placeholders, which belong to whoever is tidying up.
  const removingSelf = personId === session.person.id;
  if (!removingSelf && !isOwner && !target.isGhost) {
    throw new ForbiddenError("Only the person who made the group can remove other people.");
  }

  const sheet = await groupBalanceSheet(id);
  const balance = sheet.net.get(personId) ?? 0n;
  if (balance !== 0n) {
    throw new ForbiddenError(
      removingSelf
        ? "Settle up in this group before you leave it."
        : `${target.displayName} still has a balance here. Settle up first.`,
    );
  }

  /*
   * Any history at all, binned expenses and payments included, means they are
   * marked as left rather than deleted.
   *
   * This used to count only expenses that were not in the bin. A placeholder
   * whose only expense had been binned was then deleted outright, and the
   * database's cascade took their shares with them: restoring the expense
   * brought back a bill whose shares no longer added up, and the money they
   * owed was gone without a trace.
   */
  const [expenses, payments] = await Promise.all([
    prisma.expense.count({
      where: {
        groupId: id,
        OR: [
          { payers: { some: { personId } } },
          { splits: { some: { personId } } },
          { items: { some: { shares: { some: { personId } } } } },
        ],
      },
    }),
    prisma.settlement.count({
      where: { groupId: id, OR: [{ fromPersonId: personId }, { toPersonId: personId }] },
    }),
  ]);
  const involvement = expenses + payments;

  if (!removingSelf && !target.isGhost) await othersNeedTwoHelpers(id, session.person.id);

  if (involvement > 0) {
    await prisma.membership.update({
      where: { groupId_personId: { groupId: id, personId } },
      data: { leftAt: new Date() },
    });
  } else {
    await prisma.membership.delete({
      where: { groupId_personId: { groupId: id, personId } },
    });
    // A placeholder that was never used anywhere else is just clutter.
    if (target.isGhost) {
      const otherMemberships = await prisma.membership.count({ where: { personId } });
      if (otherMemberships === 0) {
        await prisma.person.delete({ where: { id: personId } });
      }
    }
  }

  // The owner leaving used to leave a group nobody could delete or manage.
  // Ownership passes to whoever has been in it longest.
  if (removingSelf && isOwner) {
    const successor = await prisma.membership.findFirst({
      where: { groupId: id, leftAt: null, personId: { not: personId }, person: { isGhost: false } },
      orderBy: { joinedAt: "asc" },
    });
    if (successor) {
      await prisma.membership.update({ where: { id: successor.id }, data: { role: "owner" } });
    }
  }

  await recordActivity({
    type: removingSelf ? "member.left" : "member.removed",
    actorPersonId: session.person.id,
    groupId: id,
    data: { otherPersonId: personId, groupName: group.name },
  });

  return json({ ok: true });
});
