/**
 * What an expense meant for each person on it: what they paid minus their
 * share, in minor units. Above zero they get money back; below zero they owe.
 *
 * One sum behind three places that say it: a notification's "You get back
 * €20", and Activity's and Home's "you owe €21". The saved expense works out
 * the same figure in `expenseDto`.
 */

interface Shares {
  payers: { personId: string; amount: bigint }[];
  splits: { personId: string; amount: bigint }[];
}

/** One person's stake in an expense. */
export function stakeFor(expense: Shares, personId: string): bigint {
  const paid = expense.payers
    .filter((p) => p.personId === personId)
    .reduce((total, p) => total + p.amount, 0n);
  const owed = expense.splits
    .filter((s) => s.personId === personId)
    .reduce((total, s) => total + s.amount, 0n);
  return paid - owed;
}

/**
 * Everyone's stake, kept with an Activity entry as it was when the entry was
 * written, so the row's figure always matches the amount it quotes. People it
 * didn't touch are left out. Stored only: the feed hands each person their own
 * figure (`yourNet`) and never the others'.
 */
export function stakes(expense: Shares): Record<string, string> {
  const people = new Set([
    ...expense.payers.map((p) => p.personId),
    ...expense.splits.map((s) => s.personId),
  ]);
  const result: Record<string, string> = {};
  for (const personId of people) {
    const stake = stakeFor(expense, personId);
    if (stake !== 0n) result[personId] = stake.toString();
  }
  return result;
}

/**
 * The stakes after `fromId` is found to be `intoId` (a placeholder merged
 * into a real account, or two accounts combined). Both stakes are added, as
 * the merge adds their shares. Null when `fromId` isn't in it.
 */
export function moveStake(
  nets: Record<string, string>,
  fromId: string,
  intoId: string,
): Record<string, string> | null {
  if (!(fromId in nets)) return null;
  const { [fromId]: moving, ...rest } = nets;
  const total = BigInt(moving) + BigInt(rest[intoId] ?? "0");
  if (total === 0n) delete rest[intoId];
  else rest[intoId] = total.toString();
  return rest;
}
