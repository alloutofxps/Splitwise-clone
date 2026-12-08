/**
 * Friends helping someone back in (FRIENDS-PLAN.md).
 *
 * Someone who has lost every way into Divvy calls two people they share a
 * group with. Each reads out a code, which is typed into the new phone, and an
 * hour later that phone can sign in, unless one of the account's own devices
 * stops it first. If only one person could help, one code is enough, with a
 * 24-hour wait.
 *
 * The rules are all here; the routes under api/help only call them. Each takes
 * `now`, so the tests can move the clock on. Off until every screen exists:
 * see `requireFriendsHelp`.
 */

import { prisma } from "@/lib/db";
import { generateHelpCode, generateSecret, hashSecret } from "@/lib/codes";
import { ForbiddenError, NotFoundError, RateLimitError, ValidationError } from "@/lib/errors";
import { normalizeHelpCode } from "@/lib/invite-code";
import type { DashboardDto, HelpStateDto } from "@/lib/types";
import type { HelpRequest, Person, Prisma } from "@/generated/prisma/client";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How long two people must have been in a group together before one can help. */
const TOGETHER = 30 * DAY;
/** How long a code works, and how many one person can make in a day. */
export const CODE_LASTS = 15 * MINUTE;
const CODES_A_DAY = 3;
/** How long the new phone waits: with two people's codes, and with one's. */
const WAIT_WITH_TWO = HOUR;
const WAIT_WITH_ONE = DAY;
/** How long there is to get the second code, and then to sign in. */
const SECOND_CODE_WITHIN = 2 * DAY;
const SIGN_IN_WITHIN = DAY;
/** How long friends can't help after one of the account's devices stopped it. */
const BLOCKED_AFTER_STOP = 7 * DAY;
/** How long a request that ran out unused is kept. */
const UNUSED_KEPT = 30 * DAY;

type Client = Prisma.TransactionClient | typeof prisma;

const ago = (now: Date, ms: number) => new Date(now.getTime() - ms);
const later = (now: Date, ms: number) => new Date(now.getTime() + ms);

/**
 * Switched off on the live site until "Stop it" and the rest of the screens
 * exist (FRIENDS-PLAN 7.6 takes this away). Off, the routes don't exist.
 */
export function friendsHelpOn(): boolean {
  return process.env.DIVVY_FRIENDS_HELP === "1";
}

export function requireFriendsHelp(): void {
  if (!friendsHelpOn()) throw new NotFoundError();
}

// ---------------------------------------------------------------------------
// Who can help

/** When they themselves came into the group, which `joinedAt` may predate. */
const since = (row: { joinedAt: Date; presentSince: Date | null }) => row.presentSince ?? row.joinedAt;

/** A membership that's still there and has been for 30 days. */
const longStanding = (now: Date): Prisma.MembershipWhereInput => ({
  leftAt: null,
  OR: [
    { presentSince: { lte: ago(now, TOGETHER) } },
    { presentSince: null, joinedAt: { lte: ago(now, TOGETHER) } },
  ],
});

/**
 * The people who could help `personId` back in: `known` have been in a group
 * with them for 30 days, and `able` are those of them who can help today.
 *
 * Only groups they've done something in themselves since they came in count
 * (made it, joined it, added a bill). Anyone with their friend code can put
 * them in a group, and could otherwise do that and wait 30 days.
 *
 * Someone friends let in during the last 30 days isn't able, so taking over
 * one account doesn't open the next.
 */
export async function helpersFor(
  client: Client,
  personId: string,
  now: Date,
): Promise<{ known: string[]; able: string[] }> {
  const mine = await client.membership.findMany({
    where: { personId, ...longStanding(now) },
    select: { groupId: true, joinedAt: true, presentSince: true },
  });
  const acted = await client.activity.groupBy({
    by: ["groupId"],
    where: { actorPersonId: personId, groupId: { in: mine.map((row) => row.groupId) }, type: { not: "member.left" } },
    _max: { createdAt: true },
  });
  const lastActed = new Map(acted.map((row) => [row.groupId, row._max.createdAt]));
  const groupIds = mine
    .filter((row) => (lastActed.get(row.groupId)?.getTime() ?? 0) >= since(row).getTime())
    .map((row) => row.groupId);

  const others = await client.membership.findMany({
    where: {
      groupId: { in: groupIds },
      personId: { not: personId },
      person: { isGhost: false, deletedAt: null },
      ...longStanding(now),
    },
    select: { personId: true },
  });
  const known = [...new Set(others.map((row) => row.personId))];

  const letIn = await client.helpRequest.findMany({
    where: { personId: { in: known }, doneAt: { gt: ago(now, TOGETHER) } },
    select: { personId: true },
  });
  const recently = new Set(letIn.map((row) => row.personId));
  return { known, able: known.filter((id) => !recently.has(id)) };
}

/** Whether it takes two people's codes to get into this account. */
function needsTwo(person: Pick<Person, "twoHelpersUntil">, known: string[], now: Date): boolean {
  return known.length > 1 || (person.twoHelpersUntil !== null && person.twoHelpersUntil > now);
}

/**
 * Called before someone takes another person out of a group, or deletes the
 * group: for 30 days, everyone else in it needs two people to get back in, so
 * nobody can clear the others away and be the only one left who can help.
 * With just one other person in it, they lose nobody but the one doing it.
 */
export async function othersNeedTwoHelpers(groupId: string, actorId: string, now = new Date()): Promise<void> {
  const others = await prisma.membership.findMany({
    where: { groupId, leftAt: null, personId: { not: actorId }, person: { isGhost: false, deletedAt: null } },
    select: { personId: true },
  });
  if (others.length < 2) return;
  await prisma.person.updateMany({
    where: { id: { in: others.map((row) => row.personId) } },
    data: { twoHelpersUntil: later(now, TOGETHER) },
  });
}

/** Whether one of the account's own devices stopped this in the last 7 days. */
async function stoppedLately(client: Client, personId: string, now: Date): Promise<boolean> {
  const stopped = await client.helpRequest.count({
    where: { personId, stoppedAt: { gt: ago(now, BLOCKED_AFTER_STOP) } },
  });
  return stopped > 0;
}

// ---------------------------------------------------------------------------
// The friend's side

/** A code for `helperId` to read out to `personId`. Shown once, never stored. */
export async function makeHelpCode(
  helperId: string,
  personId: string,
  now = new Date(),
): Promise<{ code: string; expiresAt: Date }> {
  return prisma.$transaction(async (tx) => {
    const person = await tx.person.findUnique({ where: { id: personId } });
    const { known, able } = await helpersFor(tx, personId, now);
    // The same answer for a stranger, a placeholder and an id that isn't there.
    if (!person || person.isGhost || person.deletedAt || !known.includes(helperId)) {
      throw new ForbiddenError("You can help someone back in once you've been in a group together for 30 days.");
    }
    if (!able.includes(helperId)) {
      throw new ForbiddenError("Friends let you back in less than 30 days ago, so you can't help anyone else yet.");
    }
    const name = person.displayName;
    if (await stoppedLately(tx, personId, now)) {
      throw new ForbiddenError(
        `One of ${name}'s devices stopped this in the last 7 days. ${name} can tap "I can't get in" and write to us instead.`,
      );
    }
    // Said now, rather than after a code that could never be enough.
    if (needsTwo(person, known, now) && able.length < 2) {
      throw new ForbiddenError(
        `It takes two people to help ${name}, and you're the only one who can right now. ${name} can tap "I can't get in" and write to us instead.`,
      );
    }

    const today = await tx.helpCode.findMany({
      where: { helperId, createdAt: { gt: ago(now, DAY) } },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    });
    if (today.length >= CODES_A_DAY) {
      const again = later(today[today.length - CODES_A_DAY].createdAt, DAY);
      throw new RateLimitError(
        Math.max(1, Math.ceil((again.getTime() - now.getTime()) / 1000)),
        "You've made three codes today. Try again tomorrow.",
      );
    }

    // One live code from them for this person. Ended, not deleted: it still
    // counts towards the three.
    await tx.helpCode.updateMany({
      where: { helperId, personId, usedAt: null, expiresAt: { gt: now } },
      data: { expiresAt: now },
    });
    const code = generateHelpCode();
    const expiresAt = later(now, CODE_LASTS);
    await tx.helpCode.create({ data: { helperId, personId, codeHash: hashSecret(code), expiresAt, createdAt: now } });
    return { code, expiresAt };
  });
}

// ---------------------------------------------------------------------------
// The new phone's side

const WITH_NAMES = {
  person: { select: { displayName: true } },
  firstHelper: { select: { displayName: true } },
  secondHelper: { select: { displayName: true } },
} satisfies Prisma.HelpRequestInclude;
type RequestWithNames = Prisma.HelpRequestGetPayload<{ include: typeof WITH_NAMES }>;

/** Still going: nobody has signed in with it, stopped it or let it run out. */
const open = (now: Date) => ({ doneAt: null, stoppedAt: null, expiresAt: { gt: now } }) satisfies Prisma.HelpRequestWhereInput;

function statusOf(request: HelpRequest, now: Date): HelpStateDto["status"] {
  if (request.doneAt) return "done";
  if (request.stoppedAt) return "stopped";
  if (request.expiresAt <= now) return "over";
  if (!request.readyAt) return "second";
  return request.readyAt <= now ? "ready" : "waiting";
}

function stateOf(request: RequestWithNames, now: Date): HelpStateDto {
  return {
    status: statusOf(request, now),
    name: request.person.displayName,
    helpers: [request.firstHelper, request.secondHelper].flatMap((helper) => (helper ? [helper.displayName] : [])),
    readyAt: request.readyAt?.toISOString() ?? null,
    expiresAt: request.expiresAt.toISOString(),
  };
}

export interface CodeTyped {
  state: HelpStateDto;
  /** Given once, with the first code. The new phone keeps it. */
  secret?: string;
  requestId: string;
  personId: string;
}

/**
 * A code typed into the new phone. The first starts a request, whose secret
 * stays on that phone; with the secret, the next is the second code. A code
 * that's refused isn't used up.
 */
export async function typeHelpCode(typed: string, secret: string | undefined, now = new Date()): Promise<CodeTyped> {
  return prisma.$transaction(async (tx) => {
    const code = await tx.helpCode.findUnique({
      where: { codeHash: hashSecret(normalizeHelpCode(typed)) },
      include: { person: true, helper: { select: { displayName: true } } },
    });
    if (!code || code.person.deletedAt) throw new NotFoundError("That code doesn't work. Check it, or ask for a new one.");
    if (code.usedAt) throw new ValidationError("That code has already been used. Ask for a new one.");
    if (code.expiresAt <= now) throw new ValidationError("That code has run out. Ask for a new one.");
    const { personId, helperId } = code;

    // Asked again, not only when the code was made: either may have changed.
    if (await stoppedLately(tx, personId, now)) {
      throw new ForbiddenError("One of your devices stopped this. You can write to us instead.");
    }
    const { known, able } = await helpersFor(tx, personId, now);
    if (!able.includes(helperId)) {
      throw new ForbiddenError(`${code.helper.displayName} can't help you any more. Ask someone else in your groups.`);
    }

    const current = secret
      ? await tx.helpRequest.findFirst({ where: { secretHash: hashSecret(secret), ...open(now) } })
      : null;
    if (current) {
      if (current.readyAt) throw new ValidationError("You don't need another code.");
      if (current.personId !== personId) {
        throw new ValidationError("That code is for a different account. Both have to be for yours.");
      }
      if (current.firstHelperId === helperId) {
        throw new ValidationError(
          `That's another code from ${code.helper.displayName}. The second has to come from someone else.`,
        );
      }
    } else if (needsTwo(code.person, known, now) && able.length < 2) {
      throw new ForbiddenError("It takes two people to help you, and only one can right now. You can write to us instead.");
    }

    await tx.helpCode.update({ where: { id: code.id }, data: { usedAt: now } });

    if (current) {
      const readyAt = later(now, WAIT_WITH_TWO);
      const request = await tx.helpRequest.update({
        where: { id: current.id },
        data: { secondHelperId: helperId, readyAt, expiresAt: later(readyAt, SIGN_IN_WITHIN) },
        include: WITH_NAMES,
      });
      return { state: stateOf(request, now), requestId: request.id, personId };
    }

    // Starting again ends the one before: the first code may have gone into
    // Safari instead of the home-screen app, which don't share storage.
    await tx.helpRequest.updateMany({ where: { personId, ...open(now) }, data: { expiresAt: now } });
    const readyAt = needsTwo(code.person, known, now) ? null : later(now, WAIT_WITH_ONE);
    const newSecret = generateSecret();
    const request = await tx.helpRequest.create({
      data: {
        personId,
        secretHash: hashSecret(newSecret),
        firstHelperId: helperId,
        readyAt,
        expiresAt: readyAt ? later(readyAt, SIGN_IN_WITHIN) : later(now, SECOND_CODE_WITHIN),
        createdAt: now,
      },
      include: WITH_NAMES,
    });
    return { state: stateOf(request, now), secret: newSecret, requestId: request.id, personId };
  });
}

const GONE = "That's no longer here. Start again with a new code.";

/** How the new phone's request is going. */
export async function helpState(secret: string, now = new Date()): Promise<HelpStateDto> {
  const request = await prisma.helpRequest.findUnique({
    where: { secretHash: hashSecret(secret) },
    include: WITH_NAMES,
  });
  if (!request) throw new NotFoundError(GONE);
  return stateOf(request, now);
}

/**
 * Uses the request to sign in: once, and only when its wait is over. One
 * update with every condition in it, so "Stop it" wins right up to here.
 */
export async function claimHelp(
  secret: string,
  now = new Date(),
): Promise<{ requestId: string; person: Person; helperIds: string[] }> {
  const secretHash = hashSecret(secret);
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.helpRequest.updateMany({
      where: { secretHash, ...open(now), readyAt: { lte: now }, person: { deletedAt: null, isGhost: false } },
      data: { doneAt: now },
    });
    const request = await tx.helpRequest.findUnique({ where: { secretHash }, include: { person: true } });
    if (!request) throw new NotFoundError(GONE);
    if (claimed.count === 0) {
      throw new ValidationError(
        {
          second: "You still need a code from one more person.",
          waiting: "It's not time yet. Try again when the wait is over.",
          ready: GONE,
          stopped: "One of your devices stopped this.",
          over: "This ran out. Start again with a new code.",
          done: "You've already signed in with this.",
        }[statusOf(request, now)],
      );
    }
    // They've lost their recovery key, whatever it showed before, so Home asks
    // them to back up their account again (server/way-back.ts).
    await tx.credential.updateMany({
      where: { personId: request.personId, kind: "recovery" },
      data: { checkedAt: null, lastUsedAt: null },
    });
    return { requestId: request.id, person: request.person, helperIds: helperIdsOf(request) };
  });
}

const helperIdsOf = (request: Pick<HelpRequest, "firstHelperId" | "secondHelperId">) =>
  [request.firstHelperId, request.secondHelperId].filter((id): id is string => id !== null);

// ---------------------------------------------------------------------------
// The old phone's side

/** For the card on Home: whoever is being helped into this account, if anyone is. */
export async function helpUnderWay(personId: string, now = new Date()): Promise<NonNullable<DashboardDto["helpRequest"]> | null> {
  if (!friendsHelpOn()) return null;
  const request = await prisma.helpRequest.findFirst({ where: { personId, ...open(now) }, include: WITH_NAMES });
  if (!request) return null;
  const { helpers, readyAt, expiresAt } = stateOf(request, now);
  return { id: request.id, helpers, readyAt, expiresAt };
}

/**
 * "Stop it", from any device signed in to the account. Codes not yet typed in
 * stop working too, and friends can't help with this account for 7 days.
 * Null when there was nothing to stop.
 */
export async function stopHelp(
  personId: string,
  now = new Date(),
): Promise<{ requestId: string; helperIds: string[] } | null> {
  return prisma.$transaction(async (tx) => {
    const request = await tx.helpRequest.findFirst({ where: { personId, ...open(now) } });
    if (!request) return null;
    await tx.helpRequest.update({ where: { id: request.id }, data: { stoppedAt: now } });
    await tx.helpCode.updateMany({
      where: { personId, usedAt: null, expiresAt: { gt: now } },
      data: { expiresAt: now },
    });
    return { requestId: request.id, helperIds: helperIdsOf(request) };
  });
}

// ---------------------------------------------------------------------------
// Tidying up, and when accounts are combined or deleted

/**
 * Hourly (server/jobs.ts). Codes go a day after they run out, so the three a
 * day still add up. Of the requests, only those that ran out unused go: one
 * that let someone in, or was stopped, is the record of it.
 */
export async function clearOldHelp(now = new Date()): Promise<{ codes: number; requests: number }> {
  const [codes, requests] = await prisma.$transaction([
    prisma.helpCode.deleteMany({ where: { expiresAt: { lt: ago(now, DAY) } } }),
    prisma.helpRequest.deleteMany({
      where: { doneAt: null, stoppedAt: null, expiresAt: { lt: ago(now, UNUSED_KEPT) } },
    }),
  ]);
  return { codes: codes.count, requests: requests.count };
}

/**
 * For combining two accounts (server/combine.ts), before the other one goes.
 * The records move with the person. Anything still under way ends: two helpers
 * may have turned out to be one person.
 */
export async function moveHelp(tx: Prisma.TransactionClient, otherId: string, keepId: string, now = new Date()) {
  await tx.helpCode.deleteMany({ where: { OR: [{ personId: otherId }, { helperId: otherId }] } });
  await tx.helpRequest.updateMany({
    where: {
      ...open(now),
      OR: [{ personId: otherId }, { firstHelperId: otherId }, { secondHelperId: otherId }],
    },
    data: { expiresAt: now },
  });
  await tx.helpRequest.updateMany({ where: { personId: otherId }, data: { personId: keepId } });
  await tx.helpRequest.updateMany({ where: { firstHelperId: otherId }, data: { firstHelperId: keepId } });
  await tx.helpRequest.updateMany({ where: { secondHelperId: otherId }, data: { secondHelperId: keepId } });

  const people = await tx.person.findMany({
    where: { id: { in: [otherId, keepId] }, twoHelpersUntil: { gt: now } },
    orderBy: { twoHelpersUntil: "desc" },
    select: { twoHelpersUntil: true },
  });
  if (people[0]) await tx.person.update({ where: { id: keepId }, data: { twoHelpersUntil: people[0].twoHelpersUntil } });
}

/** For deleting an account: what friends did to get them back in goes with it. */
export async function deleteHelp(tx: Prisma.TransactionClient, personId: string) {
  await tx.helpCode.deleteMany({ where: { OR: [{ personId }, { helperId: personId }] } });
  await tx.helpRequest.deleteMany({ where: { personId } });
}
