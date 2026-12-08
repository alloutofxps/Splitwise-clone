/**
 * The wire contract between the API and the client.
 *
 * Money is always a decimal *string* of minor units (`"1250"` = 12.50 USD) so
 * it survives JSON without float rounding. Dates are ISO strings. Both are
 * converted at the edges of the client data layer, never in components.
 */

import type { SplitMode } from "./split";
import type { DefaultSplit } from "./default-split";
export type { DefaultSplit } from "./default-split";

export type { SplitMode };

export interface PersonDto {
  id: string;
  displayName: string;
  avatarColor: string;
  avatarEmoji: string | null;
  /** True while this is a placeholder nobody has claimed yet. */
  isGhost: boolean;
}

export interface MeDto extends PersonDto {
  defaultCurrency: string;
  inviteCode: string;
  createdAt: string;
  /** When they last opened "What's new" in You, on any device (lib/whats-new.ts). */
  whatsNewSeenAt: string | null;
  paymentMethods: PaymentMethodDto[];
  /** Whoever runs Divvy, who reads what's sent with "Something wrong?". */
  readsReports?: boolean;
  /** Whether friends can help people back in yet (server/help.ts). */
  friendsHelp?: boolean;
}

/** Getting back in with friends, as the new phone sees it (server/help.ts). */
export interface HelpStateDto {
  /**
   * second: a second person's code is needed. waiting: until `readyAt`.
   * ready: it can sign in. over: it ran out, or was started again elsewhere.
   */
  status: "second" | "waiting" | "ready" | "stopped" | "over" | "done";
  /** Whose account it is, and who has helped so far. */
  name: string;
  helpers: string[];
  readyAt: string | null;
  expiresAt: string;
}

export interface ReportDto {
  id: string;
  text: string;
  path: string;
  build: string;
  device: string;
  createdAt: string;
  /** Null when it came from someone not signed in. */
  from: PersonDto | null;
}

export interface PaymentMethodDto {
  id: string;
  kind: string;
  label: string | null;
  value: string;
  sortOrder: number;
}

export interface GroupSummaryDto {
  id: string;
  name: string;
  kind: string;
  emoji: string;
  color: string;
  currency: string;
  simplifyDebts: boolean;
  /** How new expenses split unless changed; null means equally. */
  defaultSplit: DefaultSplit | null;
  inviteCode: string;
  archivedAt: string | null;
  memberCount: number;
  members: PersonDto[];
  /** Viewer's net position in this group, in the group currency. */
  yourNet: string;
  /** Total spent by the whole group, all time. */
  totalSpend: string;
  lastActivityAt: string | null;
  /** The newest group-wide entry, for a caption like "Ravi added Taxi · 2h". */
  lastActivity?: { actorPersonId: string; type: string; description: string | null } | null;
  unreadCount: number;
}

export interface GroupDetailDto extends GroupSummaryDto {
  balances: BalanceSheetDto;
  createdAt: string;
}

export interface DebtEdgeDto {
  fromPersonId: string;
  toPersonId: string;
  amount: string;
}

export interface BalanceSheetDto {
  currency: string;
  /** Person id to net position; positive means the group owes them. */
  net: Record<string, string>;
  /** Literal who-owes-whom. */
  pairwise: DebtEdgeDto[];
  /** Fewest transfers reaching the same net position. */
  simplified: DebtEdgeDto[];
  totalSpend: string;
}

export interface ExpensePayerDto {
  personId: string;
  amount: string;
}

export interface ExpenseSplitDto {
  personId: string;
  amount: string;
  included: boolean;
  weight: number | null;
  percent: number | null;
  adjustment: string | null;
}

export interface ExpenseItemDto {
  id: string;
  name: string;
  amount: string;
  quantity: number;
  sortOrder: number;
  participantIds: string[];
}

export interface AttachmentDto {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  width: number | null;
  height: number | null;
  url: string;
}

export interface ExpenseDto {
  id: string;
  groupId: string | null;
  description: string;
  notes: string | null;
  amount: string;
  currency: string;
  exchangeRate: string;
  convertedAmount: string;
  splitMode: SplitMode;
  categoryId: string;
  date: string;
  createdByPersonId: string;
  recurrenceId: string | null;
  createdAt: string;
  updatedAt: string;
  payers: ExpensePayerDto[];
  splits: ExpenseSplitDto[];
  items: ExpenseItemDto[];
  attachments: AttachmentDto[];
  commentCount: number;
  /** Viewer's stake: positive if they are up on this expense. */
  yourShare: string;
  yourNet: string;
  /** The currency `convertedAmount` and `yourNetConverted` are in. */
  settlementCurrency: string;
  /** `yourNet` in the settlement currency, apportioned so the parts still sum. */
  yourNetConverted: string;
}

export interface SettlementDto {
  id: string;
  groupId: string | null;
  fromPersonId: string;
  toPersonId: string;
  amount: string;
  currency: string;
  convertedAmount: string;
  date: string;
  note: string | null;
  method: string | null;
  createdByPersonId: string;
  createdAt: string;
}

export interface CommentDto {
  id: string;
  expenseId: string;
  personId: string;
  body: string;
  createdAt: string;
}

export interface ActivityDto {
  id: string;
  groupId: string | null;
  groupName: string | null;
  groupEmoji: string | null;
  type: string;
  actorPersonId: string;
  expenseId: string | null;
  settlementId: string | null;
  /** Set only for entries addressed to one person, such as a nudge. */
  targetPersonId: string | null;
  /**
   * For an expense outside any group: the other people on it, so the entry
   * can say who it was with where a group entry names its group.
   */
  withPersonIds?: string[] | null;
  data: ActivityData;
  createdAt: string;
  isUnread: boolean;
  /** True while this entry describes a deletion that has not been undone. */
  undoable: boolean;
}

export interface ActivityData {
  description?: string;
  amount?: string;
  currency?: string;
  /**
   * Effect on the viewer, filled in per-request from `nets` (or, for an entry
   * saved before `nets` existed, from the expense while it still matches).
   */
  yourNet?: string;
  /**
   * Everyone's stake when the entry was written (`stakes` in server/stakes.ts).
   * Kept on the server: the feed takes it out and sends only `yourNet`.
   */
  nets?: Record<string, string>;
  otherPersonId?: string;
  groupName?: string;
  changes?: string[];
  [key: string]: unknown;
}

export interface RecurrenceDto {
  id: string;
  groupId: string | null;
  description: string;
  amount: string;
  currency: string;
  categoryId: string;
  splitMode: SplitMode;
  payers: ExpensePayerDto[];
  splits: ExpenseSplitDto[];
  notes: string | null;
  frequency: RecurrenceFrequency;
  interval: number;
  startDate: string;
  nextRunAt: string;
  lastRunAt: string | null;
  endsAt: string | null;
  active: boolean;
  createdByPersonId: string;
  /** IANA zone the schedule is kept in. */
  timeZone: string;
  /** Why it was paused, when the app paused it rather than a person. */
  lastError: string | null;
}

export const RECURRENCE_FREQUENCIES = [
  "DAILY",
  "WEEKLY",
  "BIWEEKLY",
  "MONTHLY",
  "QUARTERLY",
  "YEARLY",
] as const;

export type RecurrenceFrequency = (typeof RECURRENCE_FREQUENCIES)[number];

export interface FriendDto {
  person: PersonDto;
  /**
   * Where the two of you stand in total, per currency — every shared group
   * plus the direct ledger. Positive means they owe you.
   *
   * Per currency because two people share no default currency, and netting a
   * euro against a rupee would be an invention. Across ledgers because this is
   * the answer to "how do I stand with this person", and the direct ledger
   * alone is not: it once reported "settled up" for somebody who owed two
   * thousand euros in the only group the two of them shared.
   */
  net: Record<string, string>;
  /**
   * The direct, non-group ledger only.
   *
   * Kept apart from `net` because settling is per-ledger and the detail view
   * has to be able to say which part of the total lives where.
   */
  directNet: Record<string, string>;
  /**
   * Where that total comes from, ledger by ledger, biggest first.
   *
   * Carried on the list row and not just the detail page: a single number with
   * no account of itself is the thing people distrust, and "you owe €96,14"
   * reads very differently beside the three places it came from.
   */
  ledgers: SharedLedgerDto[];
  sharedGroupIds: string[];
  /**
   * Added directly with their code, so expenses outside a group can include
   * them. People you only share a group with appear here too, but can only be
   * split with inside that group.
   */
  isFriend?: boolean;
}

/** One ledger two people share, and where they stand in it. */
export interface SharedLedgerDto {
  /** `null` for the direct, non-group ledger. */
  groupId: string | null;
  name: string | null;
  emoji: string | null;
  currency: string;
  /** Positive: they owe you. Negative: you owe them. Minor units of `currency`. */
  net: string;
  /**
   * What the group's "fewest payments" plan has pass between the two of you,
   * same sign rule, when that differs from `net`. Simplifying routes debts
   * through other people, so the group screen can show a smaller (or no)
   * payment between you than you actually owe each other. Null when the group
   * doesn't simplify, or when the two agree.
   */
  planned: string | null;
}

export interface BudgetDto {
  id: string;
  groupId: string | null;
  categoryId: string | null;
  amount: string;
  currency: string;
  period: "WEEKLY" | "MONTHLY" | "YEARLY";
  /** Spent so far in the current period, viewer's share only. */
  spent: string;
  /** Other currencies converted at today's rate to reach `spent`. */
  convertedFrom?: string[];
  /** Currencies left out because no rate was available. */
  uncounted?: string[];
}

export interface CategoryTotalDto {
  categoryId: string;
  total: string;
  yourShare: string;
  count: number;
}

export interface MonthTotalDto {
  /** "2026-08" */
  month: string;
  total: string;
  yourShare: string;
}

export interface GroupStatsDto {
  currency: string;
  totalSpend: string;
  yourTotalShare: string;
  yourTotalPaid: string;
  expenseCount: number;
  byCategory: CategoryTotalDto[];
  byMonth: MonthTotalDto[];
  byPerson: { personId: string; paid: string; share: string }[];
  largestExpense: ExpenseDto | null;
  averageExpense: string;
}

export interface DashboardDto {
  me: MeDto;
  /** Net per currency across every group and friend. */
  totals: Record<string, string>;
  /** With several currencies: roughly what they add up to in the viewer's own, at today's rate. */
  approxTotal?: { currency: string; amount: string } | null;
  groups: GroupSummaryDto[];
  friends: FriendDto[];
  unreadActivityCount: number;
  /** Whether they could get back in after losing this phone (server/way-back.ts). */
  wayBack: WayBack;
  /** Friends are helping someone into this account right now (server/help.ts). */
  helpRequest?: { id: string; helpers: string[]; readyAt: string | null; expiresAt: string } | null;
}

/**
 * "safe", or the quickest way to make it so: one Face ID to learn whether a
 * passkey is backed up, or checking (or replacing) the recovery key.
 */
export type WayBack = "safe" | "check-face-id" | "check-key";

// ---------------------------------------------------------------------------
// Request payloads
// ---------------------------------------------------------------------------

export interface ExpenseInput {
  /**
   * For an edit: the `updatedAt` the composer opened with, so the server can
   * refuse a save built on a version somebody has already replaced.
   */
  expectedUpdatedAt?: string;
  groupId?: string | null;
  /** For a direct expense with no group. */
  friendId?: string | null;
  description: string;
  notes?: string | null;
  amount: string;
  currency: string;
  exchangeRate?: string;
  splitMode: SplitMode;
  categoryId?: string | null;
  date?: string;
  payers: { personId: string; amount: string }[];
  splits: {
    personId: string;
    amount: string;
    included?: boolean;
    weight?: number | null;
    percent?: number | null;
    adjustment?: string | null;
  }[];
  items?: {
    name: string;
    amount: string;
    quantity?: number;
    participantIds: string[];
  }[];
  attachments?: { filename: string; mimeType: string; dataUrl: string }[];
  /**
   * Client-generated row id, so a replayed offline mutation collides on the
   * primary key instead of filing a second copy. Left optional because the
   * mutation hook mints one when the caller does not.
   */
  id?: string;
}

export interface SettlementInput {
  groupId?: string | null;
  fromPersonId: string;
  toPersonId: string;
  amount: string;
  currency: string;
  exchangeRate?: string;
  date?: string;
  note?: string | null;
  method?: string | null;
  /** As on `ExpenseInput`: the client-generated row id. */
  id?: string;
}
