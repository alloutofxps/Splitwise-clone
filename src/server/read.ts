/**
 * Read-side services: everything that turns database rows into the shapes the
 * client renders.
 *
 * The subtle piece is currency. An expense is stored in whatever currency it
 * was paid in, plus `convertedAmount` in the group's currency. Balances have to
 * be computed in the group currency, which means every payer and split has to
 * be converted too - and the converted parts must still sum to exactly
 * `convertedAmount`. Converting each part independently would not guarantee
 * that, so instead the converted total is *apportioned* across the parts using
 * their original amounts as weights. That is exact by construction.
 */

import { prisma } from "@/lib/db";
import { computeBalances, type BalanceEvent, type BalanceSheet } from "@/lib/balances";
import { convertedBreakdown } from "@/lib/split";
import { biggestFirst } from "@/lib/shared-ledgers";
import { groupSheets } from "./ledger";
import { stakeFor } from "./stakes";
import { DEFAULT_CATEGORY_ID } from "@/lib/categories";
import { parseDefaultSplit } from "@/lib/default-split";
import type {
  ActivityDto,
  AttachmentDto,
  BalanceSheetDto,
  CommentDto,
  ExpenseDto,
  GroupSummaryDto,
  PersonDto,
  SettlementDto,
  SplitMode,
  SharedLedgerDto,
} from "@/lib/types";
import type { Prisma } from "@/generated/prisma/client";

// ---------------------------------------------------------------------------
// Query shapes
// ---------------------------------------------------------------------------

const expenseInclude = {
  // The settlement currency lives on the group, and every row that shows an
  // amount needs it: an expense paid in pounds inside a euro group is two
  // different figures, and showing only the first leaves a list that cannot be
  // added up against the total above it.
  group: { select: { currency: true } },
  payers: true,
  splits: true,
  items: { include: { shares: true }, orderBy: { sortOrder: "asc" } },
  attachments: {
    select: {
      id: true,
      filename: true,
      mimeType: true,
      size: true,
      width: true,
      height: true,
    },
  },
  _count: { select: { comments: true } },
} satisfies Prisma.ExpenseInclude;

type ExpenseRow = Prisma.ExpenseGetPayload<{ include: typeof expenseInclude }>;

export const EXPENSE_INCLUDE = expenseInclude;

// ---------------------------------------------------------------------------
// Balances
// ---------------------------------------------------------------------------

/**
 * A group's balance sheet. Served from `server/ledger.ts`, which only refolds
 * the history when the group's ledger has actually changed.
 */
export async function groupBalanceSheet(groupId: string): Promise<BalanceSheet> {
  return (await groupSheets([groupId])).get(groupId) ?? EMPTY_SHEET;
}

/**
 * The expenses outside groups that the viewer paid for or has a share in,
 * deleted ones included. Asked from the payer and share rows, which are looked
 * up by person, rather than as "expenses with a payer or share that is me",
 * which made the database check every expense outside groups, everybody's, not
 * just the viewer's.
 */
export async function directExpenseIds(personId: string): Promise<string[]> {
  const [paid, owed] = await Promise.all([
    prisma.expensePayer.findMany({
      where: { personId, expense: { groupId: null } },
      select: { expenseId: true },
    }),
    prisma.expenseSplit.findMany({
      where: { personId, expense: { groupId: null } },
      select: { expenseId: true },
    }),
  ]);
  return [...new Set([...paid, ...owed].map((row) => row.expenseId))];
}

/**
 * Direct (non-group) balances between the viewer and everyone they have added.
 *
 * Bucketed by currency: two friends have no agreed settlement currency, so
 * "you owe Ravi 30 EUR and he owes you 400 INR" is the honest answer rather
 * than a made-up conversion.
 */
export async function directBalanceSheets(
  personId: string,
): Promise<Map<string, BalanceSheet>> {
  const [expenses, settlements] = await Promise.all([
    directExpenseIds(personId).then((ids) =>
      prisma.expense.findMany({
        where: { id: { in: ids }, deletedAt: null },
        select: {
          id: true,
          currency: true,
          amount: true,
          payers: { select: { personId: true, amount: true } },
          splits: { select: { personId: true, amount: true } },
        },
      }),
    ),
    prisma.settlement.findMany({
      where: {
        groupId: null,
        deletedAt: null,
        OR: [{ fromPersonId: personId }, { toPersonId: personId }],
      },
      select: {
        id: true,
        currency: true,
        amount: true,
        fromPersonId: true,
        toPersonId: true,
      },
    }),
  ]);

  const byCurrency = new Map<string, BalanceEvent[]>();
  const push = (currency: string, event: BalanceEvent) => {
    const list = byCurrency.get(currency) ?? [];
    list.push(event);
    byCurrency.set(currency, list);
  };

  for (const expense of expenses) {
    push(expense.currency, {
      kind: "expense",
      id: expense.id,
      paid: expense.payers.map((p) => ({ personId: p.personId, amount: p.amount })),
      owed: expense.splits
        .filter((s) => s.amount !== 0n)
        .map((s) => ({ personId: s.personId, amount: s.amount })),
    });
  }
  for (const settlement of settlements) {
    push(settlement.currency, {
      kind: "settlement",
      id: settlement.id,
      fromPersonId: settlement.fromPersonId,
      toPersonId: settlement.toPersonId,
      amount: settlement.amount,
    });
  }

  const sheets = new Map<string, BalanceSheet>();
  for (const [currency, events] of byCurrency) {
    sheets.set(currency, computeBalances(events));
  }
  return sheets;
}

// ---------------------------------------------------------------------------
// DTO shaping
// ---------------------------------------------------------------------------

export function personDto(person: {
  id: string;
  displayName: string;
  avatarColor: string;
  avatarEmoji: string | null;
  isGhost: boolean;
}): PersonDto {
  return {
    id: person.id,
    displayName: person.displayName,
    avatarColor: person.avatarColor,
    avatarEmoji: person.avatarEmoji,
    isGhost: person.isGhost,
  };
}

export function balanceSheetDto(sheet: BalanceSheet, currency: string): BalanceSheetDto {
  return {
    currency,
    net: Object.fromEntries([...sheet.net].map(([id, value]) => [id, value.toString()])),
    pairwise: sheet.pairwise.map((e) => ({
      fromPersonId: e.fromPersonId,
      toPersonId: e.toPersonId,
      amount: e.amount.toString(),
    })),
    simplified: sheet.simplified.map((e) => ({
      fromPersonId: e.fromPersonId,
      toPersonId: e.toPersonId,
      amount: e.amount.toString(),
    })),
    totalSpend: sheet.totalSpend.toString(),
  };
}

function attachmentDto(row: {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  width: number | null;
  height: number | null;
}): AttachmentDto {
  return { ...row, url: `/api/attachments/${row.id}` };
}

/**
 * Shapes an expense for the client, including the two numbers the UI leads
 * with: the viewer's share, and whether they came out ahead or behind on it.
 */
export function expenseDto(expense: ExpenseRow, viewerId: string): ExpenseDto {
  const paid = expense.payers
    .filter((p) => p.personId === viewerId)
    .reduce((total, p) => total + p.amount, 0n);
  const share = expense.splits
    .filter((s) => s.personId === viewerId)
    .reduce((total, s) => total + s.amount, 0n);

  // What the group settles in. Outside a group there is nothing to convert to,
  // so the expense's own currency is the answer and the conversion is a no-op.
  const settlementCurrency = expense.group?.currency ?? expense.currency;
  const net = paid - share;

  const converted = convertedBreakdown({
    convertedAmount: expense.convertedAmount,
    payers: expense.payers,
    splits: expense.splits,
  });
  const convertedNet =
    converted.paid
      .filter((entry) => entry.personId === viewerId)
      .reduce((total, entry) => total + entry.amount, 0n) -
    converted.owed
      .filter((entry) => entry.personId === viewerId)
      .reduce((total, entry) => total + entry.amount, 0n);

  return {
    id: expense.id,
    groupId: expense.groupId,
    description: expense.description,
    notes: expense.notes,
    amount: expense.amount.toString(),
    currency: expense.currency,
    exchangeRate: expense.exchangeRate,
    convertedAmount: expense.convertedAmount.toString(),
    settlementCurrency,
    splitMode: expense.splitMode as SplitMode,
    categoryId: expense.categoryId ?? DEFAULT_CATEGORY_ID,
    date: expense.date.toISOString(),
    createdByPersonId: expense.createdByPersonId,
    recurrenceId: expense.recurrenceId,
    createdAt: expense.createdAt.toISOString(),
    updatedAt: expense.updatedAt.toISOString(),
    payers: expense.payers.map((p) => ({
      personId: p.personId,
      amount: p.amount.toString(),
    })),
    splits: expense.splits.map((s) => ({
      personId: s.personId,
      amount: s.amount.toString(),
      included: s.included,
      weight: s.weight,
      percent: s.percent,
      adjustment: s.adjustment === null ? null : s.adjustment.toString(),
    })),
    items: expense.items.map((item) => ({
      id: item.id,
      name: item.name,
      amount: item.amount.toString(),
      quantity: item.quantity,
      sortOrder: item.sortOrder,
      participantIds: item.shares.map((s) => s.personId),
    })),
    attachments: expense.attachments.map(attachmentDto),
    commentCount: expense._count.comments,
    yourShare: share.toString(),
    yourNet: net.toString(),
    /**
     * The same position, in the currency the group settles in.
     *
     * Apportioned through `convertedBreakdown` rather than converted directly.
     * Converting one person's share on its own is off by up to a minor unit
     * against the figures the balance sheet folds, and a converted row that
     * does not reconcile against the total above it is worse than no converted
     * row at all - which is the whole reason for showing it.
     */
    yourNetConverted: convertedNet.toString(),
  };
}

export function settlementDto(row: {
  id: string;
  groupId: string | null;
  fromPersonId: string;
  toPersonId: string;
  amount: bigint;
  currency: string;
  convertedAmount: bigint;
  date: Date;
  note: string | null;
  method: string | null;
  createdByPersonId: string;
  createdAt: Date;
}): SettlementDto {
  return {
    id: row.id,
    groupId: row.groupId,
    fromPersonId: row.fromPersonId,
    toPersonId: row.toPersonId,
    amount: row.amount.toString(),
    currency: row.currency,
    convertedAmount: row.convertedAmount.toString(),
    date: row.date.toISOString(),
    note: row.note,
    method: row.method,
    createdByPersonId: row.createdByPersonId,
    createdAt: row.createdAt.toISOString(),
  };
}

export function commentDto(row: {
  id: string;
  expenseId: string;
  personId: string;
  body: string;
  createdAt: Date;
}): CommentDto {
  return {
    id: row.id,
    expenseId: row.expenseId,
    personId: row.personId,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Whether an entry is new to this person. Their own actions never are. Others'
 * are new if they happened after both the last time the person opened that
 * group and the last time they opened Activity; an entry outside any group
 * only has the second.
 */
function isUnread(
  row: { actorPersonId: string; createdAt: Date },
  groupReadAt: Date | null,
  viewer: { id: string; activitySeenAt: Date | null },
): boolean {
  if (row.actorPersonId === viewer.id) return false;
  const cutoff = latest(groupReadAt, viewer.activitySeenAt);
  return cutoff ? row.createdAt > cutoff : true;
}

function latest(a: Date | null, b: Date | null): Date | null {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

/**
 * Everything that belongs in a person's Activity feed: group-wide entries in
 * their groups, entries addressed to them (or sent by them to someone), and
 * expenses and payments outside groups that they are part of. The feed and
 * the unread badge both use this, so they can never disagree.
 *
 * `expenseIds` is `directExpenseIds(personId)`. An entry outside groups always
 * points at an expense outside groups (an expense never changes group), so
 * those ids find the same entries as asking about the expense's payers and
 * shares, without checking everybody's.
 */
export function feedScope(
  personId: string,
  groupIds: string[],
  expenseIds: string[],
): Prisma.ActivityWhereInput[] {
  return [
    { targetPersonId: personId },
    { groupId: { in: groupIds }, targetPersonId: null },
    { actorPersonId: personId, targetPersonId: { not: null } },
    { groupId: null, expenseId: { in: expenseIds } },
    {
      groupId: null,
      settlement: { OR: [{ fromPersonId: personId }, { toPersonId: personId }] },
    },
  ];
}

/**
 * Unread entries outside any group: direct expenses, payments and reminders.
 * Only other people's entries count, so the scope's "sent by you" case never
 * matches here; it stays so the badge and the feed share one scope.
 */
export async function directUnreadCount(personId: string, seenAt: Date | null): Promise<number> {
  return prisma.activity.count({
    where: {
      groupId: null,
      actorPersonId: { not: personId },
      ...(seenAt ? { createdAt: { gt: seenAt } } : {}),
      OR: feedScope(personId, [], await directExpenseIds(personId)),
    },
  });
}

/**
 * The viewer's figure for an Activity entry, in the entry's currency.
 *
 * From the stakes saved with the entry. An entry saved before they were has
 * none, so its figure comes from the expense, but only while the expense
 * still exists and still has the amount and currency the entry quotes: after
 * an edit, today's figure would contradict the row's own amount, and no figure
 * is better than a wrong one.
 */
function viewerNet(
  nets: unknown,
  data: Record<string, unknown>,
  expense: {
    deletedAt: Date | null;
    amount?: bigint;
    currency?: string;
    payers?: { personId: string; amount: bigint }[];
    splits?: { personId: string; amount: bigint }[];
  } | null | undefined,
  viewerId: string,
): string | undefined {
  if (nets && typeof nets === "object") {
    const mine = (nets as Record<string, unknown>)[viewerId];
    return typeof mine === "string" ? mine : undefined;
  }
  if (!expense || expense.deletedAt || !expense.payers || !expense.splits) return undefined;
  if (expense.amount === undefined || expense.amount.toString() !== data.amount) return undefined;
  if (expense.currency !== data.currency) return undefined;
  return stakeFor({ payers: expense.payers, splits: expense.splits }, viewerId).toString();
}

export function activityDto(
  row: {
    id: string;
    groupId: string | null;
    type: string;
    actorPersonId: string;
    expenseId: string | null;
    settlementId: string | null;
    targetPersonId?: string | null;
    data: string;
    createdAt: Date;
    group?: { name: string; emoji: string } | null;
    expense?: {
      deletedAt: Date | null;
      groupId?: string | null;
      amount?: bigint;
      currency?: string;
      payers?: { personId: string; amount: bigint }[];
      splits?: { personId: string; amount: bigint }[];
    } | null;
    settlement?: { deletedAt: Date | null } | null;
  },
  lastReadAt: Date | null,
  viewer: { id: string; activitySeenAt: Date | null },
): ActivityDto {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(row.data) as Record<string, unknown>;
  } catch {
    // A malformed payload should degrade to a bare entry, not break the feed.
    data = {};
  }

  // Everyone's stake stays here; the viewer is sent only their own.
  const { nets, ...shown } = data;
  const yourNet = viewerNet(nets, shown, row.expense, viewer.id);
  data = yourNet === undefined ? shown : { ...shown, yourNet };

  return {
    id: row.id,
    groupId: row.groupId,
    groupName: row.group?.name ?? (data.groupName as string) ?? null,
    groupEmoji: row.group?.emoji ?? null,
    type: row.type,
    actorPersonId: row.actorPersonId,
    expenseId: row.expenseId,
    settlementId: row.settlementId,
    targetPersonId: row.targetPersonId ?? null,
    // For an expense between friends rather than in a group: everyone on it
    // but the viewer, so the feed can say who it was with.
    withPersonIds:
      row.expense && !row.expense.groupId && row.expense.splits
        ? [...new Set(row.expense.splits.map((split) => split.personId))].filter((id) => id !== viewer.id)
        : null,
    data,
    createdAt: row.createdAt.toISOString(),
    isUnread: isUnread(row, lastReadAt, viewer),
    /**
     * Whether this entry describes a deletion that is still in force.
     *
     * The feed offers an undo on that basis. Deriving it from the record rather
     * than from the entry keeps the two honest with each other: restore the
     * expense from anywhere — the toast, another device, this feed — and the
     * button stops being offered here, instead of sitting there doing nothing.
     */
    undoable:
      (row.type === "expense.deleted" && row.expense?.deletedAt != null) ||
      (row.type === "settlement.deleted" && row.settlement?.deletedAt != null),
  };
}

// ---------------------------------------------------------------------------
// Group summaries
// ---------------------------------------------------------------------------

/** A group with nothing in it, so a missing precomputed sheet degrades to
 *  "no balances" rather than throwing. */
const EMPTY_SHEET: BalanceSheet = {
  net: new Map(),
  pairwise: [],
  simplified: [],
  totalSpend: 0n,
};

/**
 * Every group the viewer belongs to, folded into a balance sheet, keyed by id.
 *
 * Lifted out because two different screens need the same fold and computing it
 * twice per request means twice the queries over the same rows: the group list
 * asks "where do I stand in each group", the friends list asks "where do I
 * stand with each person", and both answers come out of these sheets.
 */
export async function groupSheetsFor(personId: string): Promise<Map<string, BalanceSheet>> {
  const memberships = await prisma.membership.findMany({
    where: { personId, leftAt: null },
    select: { groupId: true },
  });
  return groupSheets(memberships.map((membership) => membership.groupId));
}

/**
 * The pairwise position between the viewer and one other person, in one sheet.
 *
 * Pairwise rather than simplified on purpose. Simplification is a presentation
 * choice about how to *discharge* a group's debts with the fewest transfers,
 * and it will happily route your debt through somebody you have never bought
 * anything from. The question here is what these two people owe each other,
 * and only the literal ledger answers that.
 *
 * Positive means they owe the viewer.
 */
export function pairwiseNet(sheet: BalanceSheet, meId: string, otherId: string): bigint {
  const edge = sheet.pairwise.find(
    (candidate) =>
      (candidate.fromPersonId === meId && candidate.toPersonId === otherId) ||
      (candidate.fromPersonId === otherId && candidate.toPersonId === meId),
  );
  if (!edge) return 0n;
  return edge.toPersonId === meId ? edge.amount : -edge.amount;
}

/**
 * The amount the group's settle plan moves between the two, when it isn't the
 * same as what they owe each other. See `SharedLedgerDto.planned`.
 */
export function plannedNet(
  sheet: BalanceSheet,
  meId: string,
  otherId: string,
  simplify: boolean,
  net: bigint,
): string | null {
  if (!simplify) return null;
  let planned = 0n;
  for (const edge of sheet.simplified) {
    if (edge.fromPersonId === otherId && edge.toPersonId === meId) planned += edge.amount;
    if (edge.fromPersonId === meId && edge.toPersonId === otherId) planned -= edge.amount;
  }
  return planned === net ? null : planned.toString();
}

/**
 * Every ledger two people share, with where they stand in each.
 *
 * This is the list a cross-ledger settlement is built from: one row per group
 * plus one per currency of the direct ledger, each carrying its own currency
 * because a group settles in the currency it was created with and two friends
 * agree on nothing.
 *
 * Rows where the two are square are dropped — there is nothing to say about a
 * group where you owe each other nothing, and nothing to settle in it.
 */
export async function sharedLedgers(meId: string, otherId: string): Promise<SharedLedgerDto[]> {
  const [directSheets, groups] = await Promise.all([
    directBalanceSheets(meId),
    prisma.group.findMany({
      where: {
        AND: [
          { memberships: { some: { personId: meId, leftAt: null } } },
          { memberships: { some: { personId: otherId, leftAt: null } } },
        ],
      },
      select: { id: true, name: true, emoji: true, currency: true, simplifyDebts: true },
    }),
  ]);

  const ledgers: SharedLedgerDto[] = [];

  for (const [currency, sheet] of directSheets) {
    const net = pairwiseNet(sheet, meId, otherId);
    if (net !== 0n) {
      ledgers.push({ groupId: null, name: null, emoji: null, currency, net: net.toString(), planned: null });
    }
  }

  const sheets = await groupSheets(groups.map((group) => group.id));
  groups.forEach((group) => {
    const sheet = sheets.get(group.id) ?? EMPTY_SHEET;
    const net = pairwiseNet(sheet, meId, otherId);
    if (net !== 0n) {
      ledgers.push({
        groupId: group.id,
        name: group.name,
        emoji: group.emoji,
        currency: group.currency,
        net: net.toString(),
        planned: plannedNet(sheet, meId, otherId, group.simplifyDebts, net),
      });
    }
  });

  ledgers.sort(biggestFirst);

  return ledgers;
}

/**
 * The groups the viewer is in, with their current members: what Home lists,
 * or just `groupId` for one group's screen.
 */
export function groupMembershipsFor(personId: string, groupId?: string) {
  return prisma.membership.findMany({
    where: { personId, leftAt: null, ...(groupId ? { groupId } : {}) },
    include: {
      group: {
        include: {
          memberships: {
            where: { leftAt: null },
            include: { person: true },
            orderBy: { joinedAt: "asc" },
          },
        },
      },
    },
  });
}

/**
 * A group as a list row: Home's group list, and the shared part of one group's
 * screen (`api/groups/[id]`). Both are built here so they agree, above all on
 * unread: the newest group-wide entry, and entries by other people since you
 * last opened the group or Activity, whichever is later, leaving out reminders
 * between two other people.
 *
 * Deliberately batched: a naive version issues four queries per group, which is
 * fine for three groups and miserable for thirty.
 */
export async function groupSummaries(
  personId: string,
  /**
   * What the caller already has, so Home's request asks for each once. The
   * sheets may still be on their way: they are awaited last, after this
   * function's own lookups have gone out.
   */
  known: {
    memberships?: Awaited<ReturnType<typeof groupMembershipsFor>>;
    sheets?: Map<string, BalanceSheet> | Promise<Map<string, BalanceSheet>>;
    seenAt?: Date | null;
  } = {},
): Promise<GroupSummaryDto[]> {
  const memberships = known.memberships ?? (await groupMembershipsFor(personId));

  const groupIds = memberships.map((m) => m.groupId);
  if (groupIds.length === 0) return [];

  const seenAt =
    known.seenAt !== undefined
      ? known.seenAt
      : ((
          await prisma.person.findUnique({
            where: { id: personId },
            select: { activitySeenAt: true },
          })
        )?.activitySeenAt ?? null);

  const [latestActivity, unread] = await Promise.all([
    prisma.activity.groupBy({
      by: ["groupId"],
      // Group-wide entries only: a reminder between two other people is not
      // this person's news.
      where: { groupId: { in: groupIds }, targetPersonId: null },
      _max: { createdAt: true },
    }),
    // Every group has its own read cursor, so this cannot be a single `count`
    // with one cutoff - but it does not need a query per group either. The OR
    // carries each group's cutoff as its own branch, and the groupBy collapses
    // the whole thing into one row per group.
    prisma.activity.groupBy({
      by: ["groupId"],
      where: {
        actorPersonId: { not: personId },
        AND: [
          {
            // Read up to whichever is later: opening the group, or opening
            // Activity.
            OR: memberships.map((membership) => ({
              groupId: membership.groupId,
              createdAt: { gt: latest(membership.lastReadActivityAt, seenAt) ?? membership.lastReadActivityAt },
            })),
          },
          // Not a reminder between two other people, which this person never
          // sees and so can never read.
          { OR: [{ targetPersonId: null }, { targetPersonId: personId }] },
        ],
      },
      _count: { _all: true },
    }),
  ]);

  const lastActivityByGroup = new Map(
    latestActivity.map((row) => [row.groupId, row._max.createdAt]),
  );
  // The rows behind those timestamps, in one query, for the caption.
  const latestRows = latestActivity.length
    ? await prisma.activity.findMany({
        where: {
          targetPersonId: null,
          OR: latestActivity
            .filter((row) => row.groupId && row._max.createdAt)
            .map((row) => ({ groupId: row.groupId, createdAt: row._max.createdAt! })),
        },
        select: { groupId: true, actorPersonId: true, type: true, data: true, createdAt: true },
        orderBy: { createdAt: "desc" },
      })
    : [];
  const lastRowByGroup = new Map<string, (typeof latestRows)[number]>();
  for (const row of latestRows) {
    if (row.groupId && !lastRowByGroup.has(row.groupId)) lastRowByGroup.set(row.groupId, row);
  }
  // A group with nothing unread produces no row at all, hence the ?? 0 below.
  const unreadByGroup = new Map(unread.map((row) => [row.groupId, row._count._all]));

  const fetched = (await known.sheets) ?? (await groupSheets(groupIds));
  const sheets = groupIds.map((id) => fetched.get(id) ?? EMPTY_SHEET);

  return memberships.map((membership, index) => {
    const group = membership.group;
    const sheet = sheets[index];
    return {
      id: group.id,
      name: group.name,
      kind: group.kind,
      emoji: group.emoji,
      color: group.color,
      currency: group.currency,
      simplifyDebts: group.simplifyDebts,
      defaultSplit: parseDefaultSplit(group.defaultSplit),
      inviteCode: group.inviteCodeActive ? group.inviteCode : "",
      archivedAt: group.archivedAt?.toISOString() ?? null,
      memberCount: group.memberships.length,
      members: group.memberships.map((m) => personDto(m.person)),
      yourNet: (sheet.net.get(personId) ?? 0n).toString(),
      totalSpend: sheet.totalSpend.toString(),
      lastActivityAt: lastActivityByGroup.get(group.id)?.toISOString() ?? null,
      lastActivity: lastActivitySummary(lastRowByGroup.get(group.id)),
      unreadCount: unreadByGroup.get(group.id) ?? 0,
    };
  });
}

function lastActivitySummary(
  row: { actorPersonId: string; type: string; data: string } | undefined,
): GroupSummaryDto["lastActivity"] {
  if (!row) return null;
  let description: string | null = null;
  try {
    const data = JSON.parse(row.data) as { description?: unknown };
    if (typeof data.description === "string") description = data.description;
  } catch {
    // A malformed blob only costs the caption its description.
  }
  return { actorPersonId: row.actorPersonId, type: row.type, description };
}
