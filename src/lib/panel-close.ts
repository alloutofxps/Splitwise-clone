/**
 * What closing the "Who paid?" or "How does it split?" panel should do when
 * it's closed by ×, Escape, a tap outside or a swipe down rather than Done.
 *
 * Those used to throw away whatever had been changed, without a word, so a
 * split someone had carefully set up went back to "equally between 4" and
 * was saved that way. Now:
 *
 *   "keep"   what's on screen adds up and is different: save it, then close
 *   "close"  nothing to keep (unchanged, or only looked at another tab)
 *   "ask"    it was edited but doesn't add up yet: ask before throwing it away
 *
 * @param edited   the person typed, ticked or tapped something
 * @param valid    what's on screen adds up to the total
 * @param differs  what's on screen divides the money differently from when
 *                 the panel opened (only meaningful when valid)
 */
export type CloseAction = "keep" | "close" | "ask";

export function closeAction({
  edited,
  valid,
  differs,
}: {
  edited: boolean;
  valid: boolean;
  differs: boolean;
}): CloseAction {
  if (valid) return edited || differs ? "keep" : "close";
  // Not adding up only matters if the person caused it. Looking at the
  // Percent tab can show "0.1% left" for three people without anyone
  // touching a thing, and that's not worth a question.
  return edited ? "ask" : "close";
}

/** One person's part of a split or of who paid. */
export interface MoneyPart {
  personId: string;
  amount: bigint;
  /** In the split at all. Payers leave it out; it counts as true. */
  included?: boolean;
}

/**
 * Whether two lists put the same money on the same people, in any order.
 * Someone left out of the split counts the same as someone not listed.
 */
export function sameMoney(a: readonly MoneyPart[], b: readonly MoneyPart[]): boolean {
  const key = (parts: readonly MoneyPart[]) =>
    parts
      .filter((part) => part.included !== false)
      .map((part) => `${part.personId}:${part.amount}`)
      .sort()
      .join("|");
  return key(a) === key(b);
}
