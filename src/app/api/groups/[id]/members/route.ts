import { z } from "zod";
import { json, readBody, route, text } from "@/lib/api";
import { requireSession, ValidationError } from "@/lib/identity";
import { prisma } from "@/lib/db";
import { colorForName } from "@/lib/avatar";
import { normalizeInviteCode } from "@/lib/codes";
import { requireGroupAccess } from "@/server/access";
import { personDto } from "@/server/read";
import { visiblePeople } from "@/server/me";
import { recordActivity } from "@/server/write";
import {
  CODE_LOOKUP,
  CODE_LOOKUP_ACCOUNT,
  limitByAccount,
  limitByAddress,
  WRITE,
} from "@/server/rate-limit";
import { generateGhostCode } from "@/lib/codes";

type Params = { params: Promise<{ id: string }> };

const schema = z.object({
  /** Add somebody who is not on the app yet, by name. */
  name: text(60, "That name").optional(),
  /** Or add an existing person you already know, by their personal code. */
  inviteCode: z.string().trim().max(60).optional(),
  /**
   * Or by id, for somebody already on your list.
   *
   * A personal code is for adding a stranger who read it out. Somebody already
   * in your people needs no code, and requiring one meant the only reachable
   * path was typing their name — which makes a second, placeholder copy of a
   * person you already had.
   */
  personId: z.string().min(1).optional(),
});

/**
 * Adds a member.
 *
 * Two shapes, because there are two situations. Usually you are sitting at
 * dinner and one person has the app: they type "Nadia" and get a placeholder,
 * which starts collecting Nadia's share immediately. Occasionally the person is
 * already on Divvy, in which case their personal code links the real account
 * and their existing history comes with them.
 */
export const POST = route(async (request: Request, { params }: Params) => {
  const { id } = await params;
  const session = await requireSession();
  limitByAccount(session.person.id, "member-add", WRITE);
  const { group } = await requireGroupAccess(id, session.person.id);
  const input = await readBody(request, schema);

  if (input.personId) {
    const allowed = (await visiblePeople(session.person.id)).some(
      (person) => person.id === input.personId,
    );
    if (!allowed) throw new ValidationError("You're not in a group with that person.");

    const person = await prisma.person.findUnique({ where: { id: input.personId } });
    if (!person || person.deletedAt) throw new ValidationError("That person no longer exists.");
    // A placeholder belongs to the group it was typed into. Pulling it into a
    // second one silently tied two sets of balances to one made-up name -
    // the same thing the invite-code path below already refused.
    if (person.isGhost) {
      throw new ValidationError(
        `${person.displayName} isn't on Divvy yet. Add them by name here, and they can pick their name in both groups when they join.`,
      );
    }

    const existing = await prisma.membership.findUnique({
      where: { groupId_personId: { groupId: id, personId: person.id } },
    });
    if (existing && !existing.leftAt) {
      throw new ValidationError(`${person.displayName} is already in this group.`);
    }

    await prisma.membership.upsert({
      where: { groupId_personId: { groupId: id, personId: person.id } },
      create: { groupId: id, personId: person.id },
      update: { leftAt: null, presentSince: new Date() },
    });

    // Recorded like every other way in, so the group can see who added whom.
    await recordActivity({
      type: "member.added",
      actorPersonId: session.person.id,
      groupId: id,
      data: { otherPersonId: person.id, groupName: group.name },
    });

    return json({ member: personDto(person), person: personDto(person) }, { status: 201 });
  }

  if (input.inviteCode) {
    limitByAddress(request, "member-add-by-code", CODE_LOOKUP);
    limitByAccount(session.person.id, "member-add-by-code", CODE_LOOKUP_ACCOUNT);

    const person = await prisma.person.findUnique({
      // Same normalisation as everywhere else a code is typed, so "MANGO TIGER
      // 42" pasted here reaches the same person it would on the join screen.
      where: { inviteCode: normalizeInviteCode(input.inviteCode) },
    });
    // A placeholder's code is an internal handle, not something to be redeemed:
    // it belongs to whichever group created it, and pulling it into a second
    // group would silently entangle two sets of balances.
    if (!person || person.isGhost || person.deletedAt) {
      throw new ValidationError("No one has that friend code.");
    }

    const existing = await prisma.membership.findUnique({
      where: { groupId_personId: { groupId: id, personId: person.id } },
    });
    if (existing && !existing.leftAt) {
      throw new ValidationError(`${person.displayName} is already in this group.`);
    }

    await prisma.membership.upsert({
      where: { groupId_personId: { groupId: id, personId: person.id } },
      create: { groupId: id, personId: person.id },
      update: { leftAt: null, presentSince: new Date() },
    });

    await recordActivity({
      type: "member.added",
      actorPersonId: session.person.id,
      groupId: id,
      data: { otherPersonId: person.id, groupName: group.name },
    });

    return json({ member: personDto(person) }, { status: 201 });
  }

  const name = input.name?.trim();
  if (!name) throw new ValidationError("Give the person a name.");

  const duplicate = await prisma.membership.findFirst({
    where: {
      groupId: id,
      leftAt: null,
      person: { displayName: name },
    },
  });
  if (duplicate) {
    throw new ValidationError(
      `There is already a ${name} in this group. Add a surname or initial to tell them apart.`,
    );
  }

  const ghost = await prisma.person.create({
    data: {
      displayName: name,
      isGhost: true,
      createdByPersonId: session.person.id,
      defaultCurrency: group.currency,
      avatarColor: colorForName(name),
      inviteCode: generateGhostCode(),
      memberships: { create: { groupId: id } },
    },
  });

  await recordActivity({
    type: "member.added",
    actorPersonId: session.person.id,
    groupId: id,
    data: { otherPersonId: ghost.id, groupName: group.name },
  });

  return json({ member: personDto(ghost) }, { status: 201 });
});
