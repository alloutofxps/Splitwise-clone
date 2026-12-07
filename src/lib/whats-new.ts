/**
 * "What's new" in You (SIGN-IN-PLAN.md section 6, phase 5).
 *
 * A short list, newest first. Each item is a title, one or two sentences and
 * at most one button. Things people have to do go in Home's "Needs you"
 * instead, where they already look; this is for telling them what changed.
 *
 * What's been read is kept on the server (`Person.whatsNewSeenAt`), so a
 * second phone doesn't show it as new again. Someone new starts with an empty
 * list: an item from before their account was made isn't news to them.
 *
 * Every item's words go through the humanizer and the app-writing rules in
 * CLAUDE.md before they're added.
 */

/** What an item's one button does. */
export type WhatsNewAction = "back-up";

export interface WhatsNewItem {
  /** Stable, never reused. */
  id: string;
  /** When it went out, as YYYY-MM-DD: the day it reaches the live app. */
  date: string;
  title: string;
  body: string;
  /** The one button, when there is one. "back-up" shows only to someone who still needs to. */
  action?: { kind: WhatsNewAction; label: string };
}

/** Newest first. */
export const WHATS_NEW: readonly WhatsNewItem[] = [
  {
    id: "never-lose-your-account",
    date: "2026-12-07",
    title: "Never lose your account",
    body: "Divvy has no email or password, so Face ID or your recovery key is how you get back in on a new phone. Save your key to Notes, or check that Face ID is saved to your Apple or Google account.",
    action: { kind: "back-up", label: "Back up now" },
  },
];

/** The start of an item's day, in UTC, as a time. */
const dayOf = (item: WhatsNewItem) => Date.parse(`${item.date}T00:00:00Z`);

/** What someone whose account was made at `createdAt` sees: nothing that went out before then. */
export function whatsNewFor(createdAt: string, items: readonly WhatsNewItem[] = WHATS_NEW): WhatsNewItem[] {
  const joined = Date.parse(createdAt);
  return items.filter((item) => dayOf(item) > joined);
}

/** How many of what they see came out after they last opened the list. */
export function unreadWhatsNew(
  createdAt: string,
  seenAt: string | null,
  items: readonly WhatsNewItem[] = WHATS_NEW,
): number {
  const seen = seenAt ? Date.parse(seenAt) : null;
  return whatsNewFor(createdAt, items).filter((item) => seen === null || dayOf(item) > seen).length;
}

/** "7 December 2026", as the privacy page writes its date. */
export function whatsNewDate(item: WhatsNewItem): string {
  return new Date(dayOf(item)).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}
