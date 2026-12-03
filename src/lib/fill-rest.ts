import { apportion } from "./split";

/**
 * Filling in the last number for the person.
 *
 * On "Who paid?" with more than one payer, and on Exactly and Percent, every
 * number used to be typed by hand, and the panel said what was still missing.
 * Now, once everyone but one person has been typed, that last person gets
 * whatever is left, so the numbers add up without sums done in your head.
 *
 * Only numbers nobody typed are ever changed: anything typed by hand stays
 * exactly as typed. If what was typed is already over, the last person gets
 * nothing, and the panel says how much too much.
 */

interface AmountEntry {
  personId: string;
  included?: boolean;
  amount?: bigint;
}

interface PercentEntry {
  personId: string;
  included?: boolean;
  percent?: number;
}

const counted = (entry: { included?: boolean }) => entry.included !== false;

/** Exact amounts and payers: the one person not typed gets what's left. */
export function fillLastAmount<T extends AmountEntry>(
  entries: T[],
  typed: ReadonlySet<string>,
  total: bigint,
): T[] {
  const open = entries.filter((entry) => counted(entry) && !typed.has(entry.personId));
  if (open.length !== 1) return entries;
  const last = open[0].personId;
  const others = entries
    .filter((entry) => counted(entry) && entry.personId !== last)
    .reduce((sum, entry) => sum + (entry.amount ?? 0n), 0n);
  const rest = total - others;
  return entries.map((entry) =>
    entry.personId === last ? { ...entry, amount: rest > 0n ? rest : 0n } : entry,
  );
}

/** Percent: the one person not typed gets what's left of 100%. */
export function fillLastPercent<T extends PercentEntry>(
  entries: T[],
  typed: ReadonlySet<string>,
): T[] {
  const open = entries.filter((entry) => counted(entry) && !typed.has(entry.personId));
  if (open.length !== 1) return entries;
  const last = open[0].personId;
  const others = entries
    .filter((entry) => counted(entry) && entry.personId !== last)
    .reduce((sum, entry) => sum + (entry.percent ?? 0), 0);
  // Two decimals, as typed; floating point would otherwise show 33.400000000000006.
  const rest = Math.round((100 - others) * 100) / 100;
  return entries.map((entry) =>
    entry.personId === last ? { ...entry, percent: rest > 0 ? rest : 0 } : entry,
  );
}

/**
 * Picking or unpicking a payer: whoever wasn't typed by hand shares what the
 * typed amounts leave, evenly. Picking a second person splits the total
 * between the two, as before, but no longer wipes an amount already typed.
 */
export function spreadRest<T extends { personId: string; amount: bigint }>(
  payers: T[],
  typed: ReadonlySet<string>,
  total: bigint,
): T[] {
  const open = payers.filter((payer) => !typed.has(payer.personId));
  if (open.length === 0) return payers;
  const fixed = payers
    .filter((payer) => typed.has(payer.personId))
    .reduce((sum, payer) => sum + payer.amount, 0n);
  const rest = total - fixed;
  const shares = apportion(rest > 0n ? rest : 0n, open.map(() => 1));
  const byId = new Map(open.map((payer, index) => [payer.personId, shares[index]]));
  return payers.map((payer) =>
    byId.has(payer.personId) ? { ...payer, amount: byId.get(payer.personId)! } : payer,
  );
}

/**
 * Percents to start the Percent tab from: each person's exact part of the
 * money, so they make 100% and come back to the very same amounts. Rounding
 * each one first gave 33.3% three times, 99.9% in all, and the panel then
 * said 0.1% was missing before anything was typed; rounding so they make
 * 100 (33.4 or 33.34) moved money by a cent or more. The box shows two
 * decimals, "33.33"; the figure behind it is a third.
 */
export function startingPercents(shares: bigint[], total: bigint, included: boolean[]): number[] {
  const weights =
    total > 0n
      ? shares.map((share, index) => (included[index] ? Number(share) : 0))
      : included.map((isIn) => (isIn ? 1 : 0));
  const sum = weights.reduce((total, weight) => total + weight, 0);
  if (sum <= 0) return weights.map(() => 0);
  return weights.map((weight) => (weight / sum) * 100);
}
