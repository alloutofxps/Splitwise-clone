"use client";

/**
 * Data hooks.
 *
 * Everything the app renders comes from here. Two conventions:
 *
 *  - **Mutations are optimistic where the outcome is knowable.** Adding an
 *    expense updates the cache before the network round-trip, because we can
 *    compute the new balance ourselves - the server is confirming, not
 *    deciding. Anything whose result we cannot predict waits for the response.
 *
 *  - **A failed mutation queues rather than erroring**, when the failure was
 *    the network. The optimistic state stays on screen and the outbox retries.
 */

import * as React from "react";
import {
  infiniteQueryOptions,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { ApiError, api } from "./api";
import { afterMoment, whenPanelLeaving } from "@/components/ui/stage";
import { enqueue } from "./outbox";
import {
  applyOptimisticWrite,
  expenseEvent,
  optimisticExpense,
  optimisticSettlement,
  revertOptimisticWrite,
  settlementEvent,
  showQueuedDelete,
  showQueuedEdit,
  type Reversal,
} from "./optimistic";
import { newId } from "@/lib/ids";
import {
  keys,
  type DashboardPayload,
  type LedgerEntry,
  type Page,
} from "./cache-contract";

import type {
  ActivityDto,
  BudgetDto,
  ExpenseDto,
  ExpenseInput,
  GroupDetailDto,
  GroupStatsDto,
  MeDto,
  PersonDto,
  RecurrenceDto,
  SettlementDto,
  SettlementInput,
  SharedLedgerDto,
} from "@/lib/types";

// Re-exported: every screen already imports its keys and payload shapes from
// here, and moving the declarations out is a refactor of this file's internals,
// not of its public surface.
export { keys };
export type { DashboardPayload, LedgerEntry };

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export function useDashboard() {
  return useQuery({
    queryKey: keys.dashboard,
    queryFn: ({ signal }) => api.get<DashboardPayload>("/api/dashboard", signal),
    // Balances shift whenever anyone in the group adds anything, so a stale
    // window longer than a few seconds shows people the wrong number.
    staleTime: 5_000,
    retry: (count, error) => !(error instanceof ApiError && error.isUnauthorized) && count < 2,
    // When it has failed with nothing to show, the app frame appears around
    // the failure, and the frame reads this too. Fetching again because a
    // reader appeared turned that into a loop: fetch, opening outline, frame,
    // fetch. Try again, focus and reconnecting still fetch.
    retryOnMount: false,
  });
}

const groupQuery = (id: string) =>
  queryOptions({
    queryKey: keys.group(id),
    queryFn: ({ signal }) =>
      api.get<{ group: GroupDetailDto }>(`/api/groups/${id}`, signal).then((r) => r.group),
    staleTime: 5_000,
  });

export function useGroup(id: string | undefined) {
  return useQuery({ ...groupQuery(id ?? ""), enabled: Boolean(id) });
}


/**
 * The group ledger, paged.
 *
 * Infinite rather than a single fetch because the server only ever returns a
 * page: without this the app silently showed the first forty entries and
 * nothing else, which on an active group looks exactly like data loss.
 */
const groupLedgerQuery = (id: string, base: string) =>
  infiniteQueryOptions({
    queryKey: [...keys.groupLedger(id), base],
    initialPageParam: null as string | null,
    queryFn: ({ signal, pageParam }) => {
      const next = new URLSearchParams(base);
      if (pageParam) next.set("before", pageParam);
      const suffix = next.toString() ? `?${next}` : "";
      return api.get<Page<LedgerEntry>>(`/api/groups/${id}/expenses${suffix}`, signal);
    },
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 5_000,
  });

export function useGroupLedger(
  id: string | undefined,
  filters?: { q?: string; category?: string; person?: string },
) {
  const params = new URLSearchParams();
  if (filters?.q) params.set("q", filters.q);
  if (filters?.category) params.set("category", filters.category);
  if (filters?.person) params.set("person", filters.person);

  return useInfiniteQuery({ ...groupLedgerQuery(id ?? "", params.toString()), enabled: Boolean(id) });
}

export function useGroupStats(id: string | undefined) {
  return useQuery({
    queryKey: keys.groupStats(id ?? ""),
    enabled: Boolean(id),
    queryFn: ({ signal }) =>
      api.get<{ stats: GroupStatsDto }>(`/api/groups/${id}/stats`, signal).then((r) => r.stats),
    staleTime: 30_000,
  });
}

const activityQuery = infiniteQueryOptions({
  queryKey: keys.activity,
  initialPageParam: null as string | null,
  queryFn: ({ signal, pageParam }) =>
    api.get<Page<ActivityDto>>(
      pageParam ? `/api/activity?before=${encodeURIComponent(pageParam)}` : "/api/activity",
      signal,
    ),
  getNextPageParam: (last) => last.nextCursor,
  staleTime: 10_000,
});

export function useActivity() {
  return useInfiniteQuery(activityQuery);
}

export interface FriendDetail {
  person: PersonDto;
  /** The direct, non-group ledger, per currency. */
  balances: { currency: string; net: string }[];
  /** Where the two of you stand in total, per currency. */
  combined: Record<string, string>;
  /** Every shared ledger with something outstanding, biggest first. */
  ledgers: SharedLedgerDto[];
  items: LedgerEntry[];
  sharedGroups: { id: string; name: string; emoji: string; currency: string; color: string }[];
}

const friendQuery = (id: string) =>
  queryOptions({
    queryKey: keys.friend(id),
    queryFn: ({ signal }) => api.get<FriendDetail>(`/api/friends/${id}`, signal),
    staleTime: 5_000,
  });

export function useFriend(id: string | undefined) {
  return useQuery({ ...friendQuery(id ?? ""), enabled: Boolean(id) });
}

/**
 * Loads a screen's data before it is opened (MOTION-SPEC 1: no blank screens).
 *
 * Opening a group used to show blank paper, then grey shapes, then the header,
 * then the list arriving on its own: four different screens in a quarter of a
 * second. With the data already here, the screen slides in complete. Each call
 * is a no-op while what's cached is still fresh, so calling it on every touch
 * costs nothing.
 */
export function usePrefetch() {
  const client = useQueryClient();
  return React.useMemo(
    () => ({
      // Each resolves when the screen's data is in (or failed), so a tap can
      // wait for it briefly before moving.
      group: (id: string) =>
        Promise.all([client.prefetchQuery(groupQuery(id)), client.prefetchInfiniteQuery(groupLedgerQuery(id, ""))]),
      friend: (id: string) => client.prefetchQuery(friendQuery(id)),
      activity: () => client.prefetchInfiniteQuery(activityQuery),
    }),
    [client],
  );
}

export function useExpense(id: string | undefined) {
  const client = useQueryClient();
  return useQuery<ExpenseDto>({
    queryKey: keys.expense(id ?? ""),
    enabled: Boolean(id),
    queryFn: ({ signal }) =>
      api.get<{ expense: ExpenseDto }>(`/api/expenses/${id}`, signal).then((r) => r.expense),
    // The row you tapped already holds the expense, so the details open
    // complete and at their full height, then refresh quietly. Opening empty
    // and growing when the fetch landed made the whole panel jump up partway
    // through rising (MOTION-SPEC 4, panels).
    placeholderData: () => (id ? cachedExpense(client, id) : undefined),
  });
}

/** An expense already on screen somewhere: a group's list or a friend's history. */
function cachedExpense(client: QueryClient, id: string): ExpenseDto | undefined {
  for (const [, data] of client.getQueriesData<{ pages?: Page<LedgerEntry>[] }>({ queryKey: ["group"] })) {
    for (const page of data?.pages ?? []) {
      const found = page.items.find((item) => item.expense?.id === id)?.expense;
      if (found) return found;
    }
  }
  for (const [, data] of client.getQueriesData<{ items?: LedgerEntry[] }>({ queryKey: ["friend"] })) {
    const found = data?.items?.find((item) => item.expense?.id === id)?.expense;
    if (found) return found;
  }
  return undefined;
}

export function useComments(expenseId: string | undefined) {
  return useQuery({
    queryKey: keys.comments(expenseId ?? ""),
    enabled: Boolean(expenseId),
    queryFn: ({ signal }) =>
      api
        .get<{ comments: { id: string; personId: string; body: string; createdAt: string }[] }>(
          `/api/expenses/${expenseId}/comments`,
          signal,
        )
        .then((r) => r.comments),
  });
}

export function useRecurrences(groupId?: string) {
  const suffix = groupId ? `?groupId=${groupId}` : "";
  return useQuery({
    queryKey: [...keys.recurrences, groupId ?? "all"],
    queryFn: ({ signal }) =>
      api
        .get<{ recurrences: RecurrenceDto[] }>(`/api/recurrences${suffix}`, signal)
        .then((r) => r.recurrences),
    staleTime: 60_000,
  });
}

export function useBudgets() {
  return useQuery({
    queryKey: keys.budgets,
    queryFn: ({ signal }) =>
      api
        .get<{ budgets: BudgetDto[] }>(
          // "This month" on the viewer's calendar rather than the server's.
          `/api/budgets?tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`,
          signal,
        )
        .then((r) => r.budgets),
    staleTime: 60_000,
  });
}

export function useSearch(query: string) {
  return useQuery({
    queryKey: keys.search(query),
    enabled: query.trim().length >= 2,
    queryFn: ({ signal }) =>
      api.get<{ items: ExpenseDto[]; groups: { id: string; name: string; emoji: string }[] }>(
        `/api/search?q=${encodeURIComponent(query)}`,
        signal,
      ),
    staleTime: 20_000,
  });
}

// ---------------------------------------------------------------------------
// Invalidation
// ---------------------------------------------------------------------------

/**
 * After a write, anything showing a balance is wrong.
 *
 * Rather than trying to work out precisely which queries a given mutation
 * touched - which is exactly the sort of bookkeeping that rots and leaves users
 * staring at a stale number - everything balance-shaped is invalidated. These
 * are small, local requests.
 *
 * Variadic in the scopes, because an edit can move an expense between them. The
 * composer shows the scope picker when editing as well as when creating, so
 * dragging last night's dinner from the flat share into the ski trip touches
 * two groups; passing only the destination left the origin still listing the
 * row and still counting it towards a balance, with nothing on screen to
 * suggest a refresh was needed.
 *
 * Budgets and search are in here for the same reason and were both missing.
 * A budget's "spent" figure is computed from your share of the expenses, so
 * every expense write moves it, and search results embed whole expense rows,
 * so a deleted one stayed visible - and openable - until the query aged out.
 */
/**
 * Swaps the optimistic row for what the server saved, the moment it answers.
 *
 * The refetch that would otherwise do it now waits until the money moment
 * has played (see `invalidateLedger`), and until then the new row would sit
 * greyed out as "not saved yet" when it already was.
 *
 * Once the panel has started leaving, though, not in the same instant: the
 * swap redraws the whole screen, and done first it held the panel still
 * (`whenPanelLeaving`).
 */
function confirmEntry(
  client: QueryClient,
  groupId: string | null | undefined,
  saved: Pick<LedgerEntry, "id" | "kind" | "expense" | "settlement">,
) {
  if (!groupId) return;
  whenPanelLeaving(() =>
    client.setQueriesData<{ pages: Page<LedgerEntry>[]; pageParams: unknown[] }>(
      { queryKey: keys.groupLedger(groupId) },
      (data) =>
        data && {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            items: page.items.map((item) => (item.id === saved.id ? { ...item, ...saved, pending: false } : item)),
          })),
        },
    ),
  );
}

function invalidateLedger(client: QueryClient, ...scopes: (string | null | undefined)[]) {
  const queryKeys: unknown[][] = [
    [...keys.dashboard],
    [...keys.activity],
    [...keys.budgets],
    ["search"],
  ];

  const groupIds = new Set(scopes.filter((scope): scope is string => Boolean(scope)));
  for (const groupId of groupIds) {
    queryKeys.push([...keys.group(groupId)], [...keys.groupLedger(groupId)], [...keys.groupStats(groupId)]);
  }

  // A scope that is absent is a direct expense between two people, which shows
  // up on the friend screens rather than in any group.
  if (scopes.length === 0 || scopes.some((scope) => !scope)) {
    queryKeys.push(["friend"]);
  }

  // Marked out of date at once, so any screen opened from here fetches fresh;
  // fetched again, for the screens already showing, once the moment on
  // screen has played (MOTION-SPEC, money). What's showing already has its
  // new values from the optimistic write, so the refetch only confirms them,
  // and confirming mid-animation re-drew the screen under the motion.
  for (const queryKey of queryKeys) void client.invalidateQueries({ queryKey, refetchType: "none" });
  afterMoment(() => {
    for (const queryKey of queryKeys) void client.invalidateQueries({ queryKey });
  });
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/**
 * Files an expense.
 *
 * Optimistic: the row and every balance it moves are written to the cache
 * before the request goes out, and the mutation carries what it needs to
 * undo that if the server refuses. The id is generated here rather than by the
 * database, which is what makes the optimistic row and the confirmed row the
 * same row - and what makes an offline replay idempotent.
 *
 * Being offline is not a failure: the mutation queues and resolves successfully,
 * so the optimistic state stays exactly where it is.
 */
export function useCreateExpense(meId?: string) {
  const client = useQueryClient();

  return useMutation<
    ExpenseDto | null,
    Error,
    ExpenseInput & { id?: string },
    { reversal?: Reversal }
  >({
    mutationFn: async (input) => {
      const id = writeId(input, "exp");
      const body = { ...input, id };

      try {
        const result = await api.post<{ expense: ExpenseDto }>("/api/expenses", body);
        return result.expense;
      } catch (error) {
        if (error instanceof ApiError && error.isOffline) {
          // Queue and report success: the expense is real to the user now, and
          // the id guarantees it will not be filed twice when it syncs.
          await enqueue({
            id,
            path: "/api/expenses",
            method: "POST",
            body,
            label: input.description || "Expense",
          });
          return null;
        }
        throw error;
      }
    },

    onMutate: async (input) => {
      // Without a viewer id there is no way to say whose balance moved, so the
      // write stays pessimistic rather than guessing.
      if (!meId) return {};
      const id = writeId(input, "exp");

      await client.cancelQueries({ queryKey: keys.dashboard });
      if (input.groupId) {
        await client.cancelQueries({ queryKey: ["group", input.groupId] });
      }

      const group = input.groupId
        ? client.getQueryData<GroupDetailDto>(keys.group(input.groupId))
        : undefined;

      const currency = group?.currency ?? input.currency;
      const expense = optimisticExpense({ ...input, id }, meId, currency);

      return {
        reversal: applyOptimisticWrite(client, {
          groupId: input.groupId,
          currency,
          entry: {
            kind: "expense",
            id: expense.id,
            date: expense.date,
            expense,
            pending: true,
          },
          event: expenseEvent(expense),
          meId,
        }),
      };
    },

    onError: (_error, _input, context) => revertOptimisticWrite(client, context?.reversal),

    // A null result means the write is sitting in the outbox, not on the
    // server. Refetching then would replace the optimistic row with a server
    // response that does not contain it yet, and the expense would vanish from
    // the screen while still queued. The flush invalidates once it lands.
    onSettled: (expense, error, input) => {
      if (expense === null && !error) return;
      if (expense) confirmEntry(client, input.groupId, { kind: "expense", id: expense.id, expense });
      invalidateLedger(client, input.groupId);
    },
  });
}

/**
 * Edits an expense.
 *
 * `previousGroupId` is the scope the expense was in when the sheet opened, and
 * it is separate from the one in the payload because the composer lets an edit
 * change it. Invalidating only the destination left the origin group still
 * listing the row and still counting it towards a balance.
 */
export function useUpdateExpense(expenseId: string, previousGroupId?: string | null) {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async (input: ExpenseInput) => {
      try {
        const result = await api.patch<{ expense: ExpenseDto }>(
          `/api/expenses/${expenseId}`,
          input,
        );
        return result.expense;
      } catch (error) {
        if (error instanceof ApiError && error.isOffline) {
          await enqueue({
            id: `edit_${expenseId}_${Date.now()}`,
            path: `/api/expenses/${expenseId}`,
            method: "PATCH",
            body: input,
            label: `Edit to ${input.description}`,
          });
          const queued = queuedChange(client, expenseId);
          if (queued) showQueuedEdit(client, queued.old, input, queued.meId);
          return null;
        }
        throw error;
      }
    },
    onSuccess: (result, input) => {
      // Queued: the screen already shows it, and a refetch now would put the
      // old version back until the outbox sends the edit.
      if (result === null) return;
      void client.invalidateQueries({ queryKey: keys.expense(expenseId) });
      invalidateLedger(client, input.groupId, previousGroupId);
    },
  });
}

/**
 * Puts a deleted expense back.
 *
 * Pessimistic for the same reason the delete is: what changes is every balance
 * the expense touched, and guessing those only to correct them a moment later
 * is worse than a round trip on an action nobody performs in a hurry.
 */
/**
 * Puts a deleted payment back, batch and all.
 *
 * Pessimistic like its delete: the amount is known but which ledgers it lands
 * in is the server's answer, so guessing the balances would mean correcting
 * them a moment later.
 */
export function useRestoreSettlement() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async ({ id }: { id: string; groupId?: string | null }) => {
      try {
        await api.post(`/api/settlements/${id}/restore`);
      } catch (error) {
        if (error instanceof ApiError && error.isOffline) {
          await enqueue({
            id: `restore_stl_${id}`,
            path: `/api/settlements/${id}/restore`,
            method: "POST",
            body: undefined,
            label: "Restored payment",
          });
          return;
        }
        throw error;
      }
    },
    // A batch can span groups, so nothing narrower than everything is safe.
    onSuccess: () => {
      void client.invalidateQueries();
    },
  });
}

export function useRestoreExpense() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async ({ id }: { id: string; groupId?: string | null }) => {
      try {
        await api.post(`/api/expenses/${id}/restore`);
      } catch (error) {
        if (error instanceof ApiError && error.isOffline) {
          await enqueue({
            id: `restore_${id}`,
            path: `/api/expenses/${id}/restore`,
            method: "POST",
            body: undefined,
            label: "Restored expense",
          });
          return;
        }
        throw error;
      }
    },
    onSuccess: (_result, variables) => invalidateLedger(client, variables.groupId),
  });
}

export function useDeleteExpense() {
  const client = useQueryClient();

  return useMutation({
    mutationFn: async ({ id }: { id: string; groupId?: string | null }) => {
      try {
        await api.del(`/api/expenses/${id}`);
      } catch (error) {
        if (error instanceof ApiError && error.isOffline) {
          await enqueue({
            id: `del_${id}`,
            path: `/api/expenses/${id}`,
            method: "DELETE",
            body: undefined,
            label: "Deleted expense",
          });
          const queued = queuedChange(client, id);
          if (queued) showQueuedDelete(client, queued.old, queued.meId);
          return "queued" as const;
        }
        throw error;
      }
      return "sent" as const;
    },
    // Queued: as for an edit, the screen already shows it.
    onSuccess: (result, variables) => {
      if (result === "queued") return;
      invalidateLedger(client, variables.groupId);
    },
  });
}

/**
 * What showing a queued edit or delete needs: the expense as the screen has
 * it, and who is looking. Without either, the screen is left to catch up
 * once the outbox sends the change.
 */
function queuedChange(client: QueryClient, expenseId: string) {
  const meId = client.getQueryData<DashboardPayload>(keys.dashboard)?.me.id;
  const old = client.getQueryData<ExpenseDto>(keys.expense(expenseId)) ?? cachedExpense(client, expenseId);
  return meId && old ? { meId, old } : null;
}

/** Records a payment, with the same optimistic treatment as an expense. */
/**
 * One payment that squares up every ledger you share with somebody.
 *
 * Deliberately pessimistic where `useCreateSettlement` is optimistic. An
 * optimistic fold would have to guess how the amount lands across several
 * groups, and the balance it guessed for each would be the one thing the user
 * cannot check by eye — the server decides direction and apportionment from
 * the ledgers as they stand, so the honest thing is to wait for its answer.
 *
 * The row ids are still generated here, so a replay from the outbox collides
 * on the primary key and the batch cannot be filed twice.
 */
export function useSettleWithPerson() {
  const client = useQueryClient();

  return useMutation<
    { batchId: string; settlements: SettlementDto[] } | null,
    Error,
    {
      personId: string;
      currency: string;
      method: string | null;
      note: string | null;
      rows: { groupId: string | null; amount: string }[];
    }
  >({
    mutationFn: async (input) => {
      const batchId = newId("btc");
      const body = {
        batchId,
        personId: input.personId,
        currency: input.currency,
        method: input.method,
        note: input.note,
        rows: input.rows.map((row, index) => ({
          ...row,
          id: `${batchId.replace("btc_", "stl_")}_${index}`,
        })),
      };

      try {
        return await api.post<{ batchId: string; settlements: SettlementDto[] }>(
          "/api/settlements/batch",
          body,
        );
      } catch (error) {
        if (error instanceof ApiError && error.isOffline) {
          await enqueue({
            id: batchId,
            path: "/api/settlements/batch",
            method: "POST",
            body,
            label: "Payment",
          });
          return null;
        }
        throw error;
      }
    },

    // Every ledger it touched, plus the friends list and the home totals.
    onSuccess: () => {
      void client.invalidateQueries();
    },
  });
}

export function useCreateSettlement(meId?: string) {
  const client = useQueryClient();

  return useMutation<SettlementDto | null, Error, SettlementInput, { reversal?: Reversal }>({
    mutationFn: async (input) => {
      const id = writeId(input, "stl");
      const body = { ...input, id };
      try {
        const result = await api.post<{ settlement: SettlementDto }>("/api/settlements", body);
        return result.settlement;
      } catch (error) {
        if (error instanceof ApiError && error.isOffline) {
          await enqueue({
            id,
            path: "/api/settlements",
            method: "POST",
            body,
            label: "Payment",
          });
          return null;
        }
        throw error;
      }
    },

    onMutate: async (input) => {
      if (!meId) return {};

      await client.cancelQueries({ queryKey: keys.dashboard });
      if (input.groupId) {
        await client.cancelQueries({ queryKey: ["group", input.groupId] });
      }

      const group = input.groupId
        ? client.getQueryData<GroupDetailDto>(keys.group(input.groupId))
        : undefined;

      const currency = group?.currency ?? input.currency;
      const settlement = optimisticSettlement(
        { ...input, id: writeId(input, "stl") },
        meId,
        currency,
      );

      return {
        reversal: applyOptimisticWrite(client, {
          groupId: input.groupId,
          currency,
          entry: {
            kind: "settlement",
            id: settlement.id,
            date: settlement.date,
            settlement,
            pending: true,
          },
          event: settlementEvent(settlement),
          meId,
        }),
      };
    },

    onError: (_error, _input, context) => revertOptimisticWrite(client, context?.reversal),
    // As above: a queued write must not be reconciled against a server that has
    // not seen it.
    onSettled: (settlement, error, input) => {
      if (settlement === null && !error) return;
      if (settlement) confirmEntry(client, input.groupId, { kind: "settlement", id: settlement.id, settlement });
      invalidateLedger(client, input.groupId);
    },
  });
}

/**
 * One id per submission, stable across `onMutate` and `mutationFn`.
 *
 * React Query runs those in that order against the same variables object, so
 * the id is minted once and stashed on it. Generating one in each place would
 * file the optimistic row under an id the server never sees, leaving a
 * duplicate on screen until the refetch cleared it - and would break the
 * idempotency the offline outbox depends on.
 */
function writeId<T extends { id?: string }>(input: T, prefix: string): string {
  if (!input.id) input.id = newId(prefix);
  return input.id;
}

/**
 * Removes a friend.
 *
 * The server refuses while any currency between the two of you is unsettled,
 * which is the guard that matters: forgetting somebody is not a way to forget
 * what you owe them. Pessimistic, because the answer depends on a balance the
 * client would have to recompute to predict.
 */
/** Adds someone you share a group with as a friend. */
export function useAddFriend() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id }: { id: string }) => api.post(`/api/friends/${id}`, {}),
    onSuccess: () => invalidateLedger(client, null),
  });
}

export function useRemoveFriend() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id }: { id: string }) => api.del(`/api/friends/${id}`),
    onSuccess: () => invalidateLedger(client, null),
  });
}

/**
 * Undoes a payment. Queued when offline, like deleting an expense - it used to
 * be the one delete in the app that simply failed without a connection. The
 * server treats deleting twice as success, so a replay is harmless.
 */
export function useDeleteSettlement() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ id }: { id: string; groupId?: string | null }) => {
      try {
        await api.del(`/api/settlements/${id}`);
      } catch (error) {
        if (error instanceof ApiError && error.isOffline) {
          await enqueue({
            id: `del_stl_${id}`,
            path: `/api/settlements/${id}`,
            method: "DELETE",
            body: undefined,
            label: "Deleted payment",
          });
          return;
        }
        throw error;
      }
    },
    onSuccess: (_result, variables) => invalidateLedger(client, variables.groupId),
  });
}

/**
 * Removes a receipt from an expense.
 *
 * Not queued for offline replay: the photo is still visible until the request
 * lands, and pretending a removal happened while the bytes are still on the
 * server is the wrong way to fail for something whose whole purpose is getting
 * a card number off a shared screen.
 */
export function useDeleteAttachment(expenseId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id }: { id: string; groupId?: string | null }) =>
      api.del(`/api/attachments/${id}`),
    onSuccess: (_result, variables) => {
      void client.invalidateQueries({ queryKey: keys.expense(expenseId) });
      invalidateLedger(client, variables.groupId);
    },
  });
}

export function useAddComment(expenseId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: string) => api.post(`/api/expenses/${expenseId}/comments`, { body }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.comments(expenseId) });
      void client.invalidateQueries({ queryKey: keys.expense(expenseId) });
      void client.invalidateQueries({ queryKey: keys.activity });
    },
  });
}

/**
 * Sets or clears a budget.
 *
 * PUT rather than POST because a budget is identified by its *scope* - the
 * person, group, category and period together - not by a row id. Setting one
 * twice for the same scope replaces it, and an amount of zero removes it, which
 * is what the delete affordance sends.
 */
export function useSetBudget() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      groupId?: string | null;
      categoryId?: string | null;
      amount: string;
      currency: string;
      period: BudgetDto["period"];
    }) => api.put("/api/budgets", input),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.budgets });
    },
  });
}

/**
 * Reminds somebody about a debt.
 *
 * Not queued for offline replay and deliberately not optimistic: the server
 * decides whether the debt exists and whether one has already been sent today,
 * and showing "reminded" for something the server then refuses would be worse
 * than waiting for the answer.
 */
export function useNudge() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { personId: string; groupId?: string | null }) =>
      api.post<{ amount: string; currency: string }>("/api/nudges", input),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.activity });
    },
  });
}

export function useCreateGroup() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      name: string;
      kind: string;
      emoji: string;
      color: string;
      currency: string;
      simplifyDebts: boolean;
      placeholderNames: string[];
      /** People already on your list, added without making a second copy of them. */
      memberIds?: string[];
    }) => api.post<{ group: { id: string } }>("/api/groups", input),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.dashboard });
      // A new group changes who each of these screens shows.
    },
  });
}

export function useUpdateGroup(groupId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: Record<string, unknown>) => api.patch(`/api/groups/${groupId}`, input),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.group(groupId) });
      void client.invalidateQueries({ queryKey: keys.dashboard });
    },
  });
}

export function useAddMember(groupId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { name?: string; inviteCode?: string; personId?: string }) =>
      api.post<{ member: PersonDto }>(`/api/groups/${groupId}/members`, input),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.group(groupId) });
      void client.invalidateQueries({ queryKey: keys.dashboard });
    },
  });
}

/**
 * Says a placeholder and a real person are the same person.
 *
 * Every cache is dropped rather than a chosen few: the merge rewrites who owes
 * what across every group the placeholder appeared in, not just the one being
 * looked at, and a stale list somewhere else would still be offering a name
 * that no longer exists.
 */
export function useMergePerson() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { ghostId: string; intoPersonId: string }) =>
      api.post<{ person: PersonDto }>(`/api/people/${input.ghostId}/merge`, {
        intoPersonId: input.intoPersonId,
      }),
    onSuccess: () => {
      void client.invalidateQueries();
    },
  });
}

export function useRemoveMember(groupId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (personId: string) =>
      api.del(`/api/groups/${groupId}/members/${personId}`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.group(groupId) });
      void client.invalidateQueries({ queryKey: keys.dashboard });
    },
  });
}

export function useUpdateProfile() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: Partial<Pick<MeDto, "displayName" | "avatarColor" | "avatarEmoji" | "defaultCurrency">>) =>
      api.patch<{ me: MeDto }>("/api/identity", input),
    /*
     * A name and an avatar are copied into every payload that renders the
     * person rather than looked up from one place: `groupDto` carries its own
     * `members`, the friend screens carry their counterpart, and the activity
     * feed carries the actor. Invalidating only the dashboard therefore leaves
     * a copy of the old name in every one of those cache entries.
     *
     * Measured, the screens do currently update: the account screen is a
     * different route, so the group query is inactive while the rename
     * happens, and with no `staleTime` configured (the default is 0) it
     * refetches when the group remounts. Renaming and going back showed the
     * new initial.
     *
     * These calls are here because that correctness is accidental. It rests
     * entirely on a global default in `providers.tsx` that nothing connects to
     * this mutation — the day somebody sets `staleTime` to keep the app quiet
     * on a slow connection, every group and friend screen starts showing the
     * old name with nothing to explain why. Invalidating here states the
     * dependency where it can be read.
     */
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.dashboard });
      // Prefix keys: one call each covers every group and every friend.
      void client.invalidateQueries({ queryKey: ["group"] });
      void client.invalidateQueries({ queryKey: ["friend"] });
      void client.invalidateQueries({ queryKey: keys.activity });
    },
  });
}

/**
 * Marks the whole Activity feed as seen. The feed itself is left as it was
 * fetched, so this visit still shows which entries were new; the badge and
 * the group dots clear straight away.
 */
export function useMarkActivitySeen() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.post("/api/activity/read"),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.dashboard });
    },
  });
}

/**
 * Marks "What's new" as read on the server, so the dot in You goes on every
 * device. It goes here at once; if the request fails, the next refresh of
 * the dashboard brings it back.
 */
export function useMarkWhatsNewRead() {
  const client = useQueryClient();
  const setSeen = (whatsNewSeenAt: string) =>
    client.setQueryData<DashboardPayload>(keys.dashboard, (dashboard) =>
      dashboard ? { ...dashboard, me: { ...dashboard.me, whatsNewSeenAt } } : dashboard,
    );
  return useMutation({
    mutationFn: () => api.post<{ whatsNewSeenAt: string }>("/api/whats-new/read"),
    onMutate: () => setSeen(new Date().toISOString()),
    onSuccess: (answer) => setSeen(answer.whatsNewSeenAt),
    onError: () => void client.invalidateQueries({ queryKey: keys.dashboard }),
  });
}

export function useMarkGroupRead(groupId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.post(`/api/groups/${groupId}/read`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.dashboard });
      void client.invalidateQueries({ queryKey: keys.activity });
    },
  });
}
