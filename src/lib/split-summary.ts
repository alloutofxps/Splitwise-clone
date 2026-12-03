/**
 * What the composer's "Paid by" and "Split" rows say.
 *
 * The rows used to be one short sentence ("Paid by 2 people · split by
 * shares") that hid the very numbers worth checking before saving. These say
 * who and how much in plain words, with the split panel's own tab names, so
 * the row and the panel it opens read as one thing.
 */
import { formatMoney } from "./money";
import type { SplitMode, SplitParticipant } from "./split";

/** A person's name as the row shows it: "You" for whoever is adding it. */
export type NameOf = (personId: string) => string;

/** "You", "Sam", or with two payers "You €80.00, Sam €40.00". */
export function payerSummary(
  payers: { personId: string; amount: bigint }[],
  nameOf: NameOf,
  currency: string,
): string {
  if (payers.length === 0) return "Nobody yet";
  if (payers.length === 1) return nameOf(payers[0].personId);
  return payers
    .map((payer) => `${nameOf(payer.personId)} ${formatMoney(payer.amount, currency)}`)
    .join(", ");
}

/**
 * "Equally, 4 people", "Equally, 3 of 4 people", "By shares: You 2, others 1".
 *
 * `splits` is what the split works out to (resolveSplit), used for exact
 * amounts; it may be empty while there is no total yet.
 */
export function splitSummary({
  mode,
  participants,
  splits,
  itemCount,
  nameOf,
  currency,
}: {
  mode: SplitMode;
  participants: SplitParticipant[];
  splits: { personId: string; amount: bigint; included: boolean }[];
  itemCount: number;
  nameOf: NameOf;
  currency: string;
}): string {
  const everyone = participants.length;
  const people = (n: number) => (n === 1 ? "1 person" : `${n} people`);

  switch (mode) {
    case "EQUAL": {
      const included = participants.filter((p) => p.included !== false);
      if (included.length === 0) return "Nobody yet";
      if (included.length === 1 && everyone > 1) return `Just ${nameOf(included[0].personId)}`;
      if (included.length === everyone) return `Equally, ${people(everyone)}`;
      return `Equally, ${included.length} of ${people(everyone)}`;
    }
    case "EXACT": {
      const amounts = splits.filter((s) => s.included && s.amount > 0n);
      if (amounts.length === 0) return `Exactly, ${people(everyone)}`;
      return `Exactly: ${listed(
        amounts.map((s) => ({ personId: s.personId, value: formatMoney(s.amount, currency) })),
        nameOf,
        amounts.length === everyone,
      )}`;
    }
    case "PERCENT": {
      const shares = participants.filter((p) => (p.percent ?? 0) > 0);
      if (shares.length === 0) return `By percent, ${people(everyone)}`;
      return `By percent: ${listed(
        shares.map((p) => ({ personId: p.personId, value: `${trim(p.percent ?? 0)}%` })),
        nameOf,
        shares.length === everyone,
      )}`;
    }
    case "SHARES": {
      const shares = participants.filter((p) => (p.weight ?? 0) > 0);
      if (shares.length === 0) return `By shares, ${people(everyone)}`;
      return `By shares: ${listed(
        shares.map((p) => ({ personId: p.personId, value: trim(p.weight ?? 0) })),
        nameOf,
        shares.length === everyone,
      )}`;
    }
    case "ADJUSTMENT": {
      const extras = participants.filter((p) => (p.adjustment ?? 0n) !== 0n);
      if (extras.length === 0) return `Equally plus extras, ${people(everyone)}`;
      return `Equally plus extras: ${extras
        .map((p) => `${nameOf(p.personId)} ${formatMoney(p.adjustment ?? 0n, currency, { signed: true })}`)
        .join(", ")}`;
    }
    case "ITEMIZED":
      return itemCount === 1 ? "By item: 1 item" : `By item: ${itemCount} items`;
    default:
      return "Equally";
  }
}

/**
 * "You 2, others 1": whoever differs by name, and the most common value as
 * "others" once at least two people share it. "1 each" when nobody differs.
 * When someone is left out, "others" and "each" would suggest they're in it
 * too, so then everyone in it is named.
 */
function listed(
  entries: { personId: string; value: string }[],
  nameOf: NameOf,
  everyoneIn: boolean,
): string {
  const all = () => entries.map((e) => `${nameOf(e.personId)} ${e.value}`).join(", ");
  if (!everyoneIn) return all();
  const counts = new Map<string, number>();
  for (const entry of entries) counts.set(entry.value, (counts.get(entry.value) ?? 0) + 1);
  if (counts.size === 1) return `${entries[0].value} each`;

  let common = "";
  let most = 1;
  for (const [value, count] of counts) {
    if (count > most) {
      common = value;
      most = count;
    }
  }
  if (!common) return all();

  const named = entries
    .filter((e) => e.value !== common)
    .map((e) => `${nameOf(e.personId)} ${e.value}`);
  return `${named.join(", ")}, others ${common}`;
}

/** 33.33 stays 33.33; 50 stays 50, not 50.00. */
function trim(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** One person in "Who paid and who owes": what they put in, their share, and the difference. */
export interface Standing {
  personId: string;
  paid: bigint;
  share: bigint;
  /** Above zero: they get money back. Below: they owe it. */
  net: bigint;
}

/**
 * Everyone who paid or has a share, each once: payers first, then the rest in
 * the split's order, as the saved expense lists them. Someone who paid but
 * isn't in the split is included: they're the one owed the money.
 */
export function standings(
  payers: { personId: string; amount: bigint }[],
  splits: { personId: string; amount: bigint; included: boolean }[],
): Standing[] {
  const ids = [
    ...new Set([
      ...payers.filter((p) => p.amount !== 0n).map((p) => p.personId),
      ...splits.filter((s) => s.included || s.amount !== 0n).map((s) => s.personId),
    ]),
  ];
  return ids.map((personId) => {
    const paid = payers.filter((p) => p.personId === personId).reduce((t, p) => t + p.amount, 0n);
    const share = splits.find((s) => s.personId === personId)?.amount ?? 0n;
    return { personId, paid, share, net: paid - share };
  });
}

/** "gets back €32.00", "owes €24.00", "even"; "get back" and "owe" for you. */
export function standingWords(net: bigint, isMe: boolean, currency: string): string {
  if (net === 0n) return "even";
  const amount = formatMoney(net < 0n ? -net : net, currency);
  if (net > 0n) return `${isMe ? "get back" : "gets back"} ${amount}`;
  return `${isMe ? "owe" : "owes"} ${amount}`;
}

/**
 * The result in one line, for while the keypad covers the full list:
 * "You get back €90.00 · 3 people owe €30.00 each".
 */
export function standingLine(list: Standing[], meId: string, nameOf: NameOf, currency: string): string {
  const parts: string[] = [];
  const mine = list.find((s) => s.personId === meId);
  if (mine && mine.net !== 0n) parts.push(`You ${standingWords(mine.net, true, currency)}`);

  const others = list.filter((s) => s.personId !== meId);
  for (const side of [others.filter((s) => s.net > 0n), others.filter((s) => s.net < 0n)]) {
    if (side.length === 0) continue;
    if (side.length === 1) {
      parts.push(`${nameOf(side[0].personId)} ${standingWords(side[0].net, false, currency)}`);
      continue;
    }
    const gets = side[0].net > 0n;
    const verb = gets ? "get back" : "owe";
    const amounts = side.map((s) => (s.net < 0n ? -s.net : s.net));
    const same = amounts.every((a) => a === amounts[0]);
    const total = amounts.reduce((t, a) => t + a, 0n);
    parts.push(
      same
        ? `${side.length} people ${verb} ${formatMoney(amounts[0], currency)} each`
        : `${side.length} people ${verb} ${formatMoney(total, currency)} in all`,
    );
  }
  return parts.length > 0 ? parts.join(" · ") : "Everyone's even";
}
