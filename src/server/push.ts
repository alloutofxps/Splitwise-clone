// web-push 4 is an ES module with named exports only; it has no default.
import * as webpush from "web-push";
import { prisma } from "@/lib/db";
import { log } from "@/lib/log";
import { abs, formatMoney } from "@/lib/money";
import type { ActivityData, HelpStateDto } from "@/lib/types";
import { stakeFor } from "./stakes";

/**
 * Phone notifications.
 *
 * Every write in the app already records an Activity row, in about twenty
 * places, several inside transactions. Rather than send from each of them,
 * a background job (see jobs.ts) picks up new rows every few seconds and
 * sends from here. Nothing on the save path waits on a push service, and no
 * kind of change can be forgotten.
 *
 * Off unless VAPID keys are set: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, and
 * optionally VAPID_SUBJECT (a mailto: or https: address the push services can
 * contact). Generate a pair with `npx web-push generate-vapid-keys`.
 */

const PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY ?? "";
const PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY ?? "";
const SUBJECT = process.env.VAPID_SUBJECT || process.env.DIVVY_ORIGIN || "mailto:divvy@localhost";

/** Older than this and an entry is marked done without sending: a server that was down for an hour should not wake everyone with an hour of old news. */
const FRESH_FOR_MS = 10 * 60_000;
const BATCH = 100;

/**
 * The browsers' own push services. A subscription is just a URL the server
 * will later POST to, so accepting any https address would let anyone make
 * this server call hosts of their choosing - including ones on its private
 * network. Only the real services are accepted.
 */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/, // Chrome, Edge on Android, most Chromium browsers
  /^android\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/, // Firefox
  /^web\.push\.apple\.com$/, // Safari and home-screen apps on iPhone
  /\.push\.apple\.com$/,
  /\.notify\.windows\.com$/, // Edge on Windows
];

export function isPushServiceUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.port && PUSH_HOSTS.some((host) => host.test(url.hostname));
  } catch {
    return false;
  }
}

let configured = false;

function pushConfigured(): boolean {
  return PUBLIC_KEY.length > 0 && PRIVATE_KEY.length > 0;
}

export function pushPublicKey(): string | null {
  return pushConfigured() ? PUBLIC_KEY : null;
}

function ensureConfigured(): boolean {
  if (!pushConfigured()) return false;
  if (!configured) {
    webpush.setVapidDetails(SUBJECT, PUBLIC_KEY, PRIVATE_KEY);
    configured = true;
  }
  return true;
}

interface PendingActivity {
  id: string;
  type: string;
  groupId: string | null;
  actorPersonId: string;
  targetPersonId: string | null;
  data: string;
  actor: { displayName: string };
  group: { name: string; emoji: string } | null;
  expense: {
    currency: string;
    payers: { personId: string; amount: bigint }[];
    splits: { personId: string; amount: bigint }[];
  } | null;
  settlement: { fromPersonId: string; toPersonId: string; amount: bigint; currency: string } | null;
}

export interface PushMessage {
  title: string;
  body: string;
  url: string;
  /** Collapses repeats about the same thing into one notification. */
  tag: string;
}

/** Who should hear about an entry: the people it concerns, never the person who did it. */
export function recipientsFor(activity: PendingActivity, groupMemberIds: string[]): string[] {
  const ids = new Set<string>();
  switch (activity.type) {
    case "expense.created":
    case "expense.updated":
    case "expense.deleted":
    case "comment.created":
    case "recurrence.fired":
      if (activity.expense) {
        for (const p of activity.expense.payers) ids.add(p.personId);
        for (const s of activity.expense.splits) if (s.amount !== 0n) ids.add(s.personId);
      }
      break;
    case "settlement.created":
    case "settlement.deleted":
      if (activity.settlement) {
        ids.add(activity.settlement.fromPersonId);
        ids.add(activity.settlement.toPersonId);
      }
      break;
    case "nudge.sent":
      if (activity.targetPersonId) ids.add(activity.targetPersonId);
      break;
    case "member.joined":
      for (const id of groupMemberIds) ids.add(id);
      break;
    default:
      break;
  }
  // A repeating expense has no person behind it, so its creator still hears.
  if (activity.type !== "recurrence.fired") ids.delete(activity.actorPersonId);
  return [...ids];
}

/** The words on the notification, from this recipient's point of view. */
export function messageFor(activity: PendingActivity, recipientId: string): PushMessage | null {
  let data: ActivityData = {};
  try {
    data = JSON.parse(activity.data) as ActivityData;
  } catch {
    // An unreadable summary still gets a generic notification below.
  }
  const who = activity.actor.displayName;
  const what = typeof data.description === "string" ? `“${data.description}”` : "an expense";
  const title = activity.group ? `${activity.group.emoji} ${activity.group.name}` : "Divvy";
  const url = activity.groupId ? `/groups/${activity.groupId}` : "/activity";
  const tag = `${activity.type}:${activity.id}`;

  const money = (minor: bigint | string | undefined, currency: string | undefined) =>
    minor !== undefined && currency ? formatMoney(BigInt(minor), currency) : null;

  // What this expense means for the person reading it.
  const stake = (() => {
    if (!activity.expense) return "";
    const net = stakeFor(activity.expense, recipientId);
    if (net === 0n) return "";
    const amount = formatMoney(abs(net), activity.expense.currency);
    return net < 0n ? ` Your share is ${amount}.` : ` You get back ${amount}.`;
  })();

  switch (activity.type) {
    case "expense.created": {
      const total = money(data.amount, data.currency);
      return { title, url, tag, body: `${who} added ${what}${total ? ` (${total})` : ""}.${stake}` };
    }
    case "expense.updated":
      return { title, url, tag, body: `${who} changed ${what}.${stake}` };
    case "expense.deleted":
      return { title, url, tag, body: `${who} deleted ${what}.` };
    case "recurrence.fired": {
      const total = money(data.amount, data.currency);
      return { title, url, tag, body: `${what} was added automatically${total ? ` (${total})` : ""}.${stake}` };
    }
    case "comment.created": {
      const preview = typeof data.preview === "string" ? `: ${data.preview}` : ".";
      return { title, url, tag, body: `${who} commented on ${what}${preview}` };
    }
    case "settlement.created": {
      const s = activity.settlement;
      if (!s) return null;
      const amount = formatMoney(s.amount, s.currency);
      if (s.toPersonId === recipientId) {
        return { title, url, tag, body: s.fromPersonId === activity.actorPersonId ? `${who} paid you ${amount}.` : `${who} saved a payment of ${amount} to you.` };
      }
      return { title, url, tag, body: `${who} saved a payment of ${amount} from you.` };
    }
    case "settlement.deleted":
      return { title, url, tag, body: `${who} deleted a payment.` };
    case "nudge.sent": {
      const amount = money(data.amount, data.currency);
      return { title, url, tag, body: `${who} reminded you that you owe ${amount ?? "them money"}.` };
    }
    case "member.joined":
      return { title, url, tag, body: `${who} joined the group.` };
    default:
      return null;
  }
}

/**
 * Sends notifications for new activity. Run by the push job; returns how many
 * were delivered to a push service.
 */
export async function sendPendingNotifications(now = new Date()): Promise<number> {
  const freshSince = new Date(now.getTime() - FRESH_FOR_MS);

  if (!ensureConfigured()) {
    // Nothing can be sent, so keep the backlog from growing.
    await prisma.activity.updateMany({ where: { notifiedAt: null }, data: { notifiedAt: now } });
    return 0;
  }

  await prisma.activity.updateMany({
    where: { notifiedAt: null, createdAt: { lt: freshSince } },
    data: { notifiedAt: now },
  });

  const pending: PendingActivity[] = await prisma.activity.findMany({
    where: { notifiedAt: null },
    orderBy: { createdAt: "asc" },
    take: BATCH,
    select: {
      id: true,
      type: true,
      groupId: true,
      actorPersonId: true,
      targetPersonId: true,
      data: true,
      actor: { select: { displayName: true } },
      group: { select: { name: true, emoji: true } },
      expense: {
        select: {
          currency: true,
          payers: { select: { personId: true, amount: true } },
          splits: { select: { personId: true, amount: true } },
        },
      },
      settlement: { select: { fromPersonId: true, toPersonId: true, amount: true, currency: true } },
    },
  });
  if (pending.length === 0) return 0;

  // Claimed before sending: a notification missed is better than one sent
  // twice by a job that ran again after a slow push service.
  await prisma.activity.updateMany({
    where: { id: { in: pending.map((a) => a.id) } },
    data: { notifiedAt: now },
  });

  let delivered = 0;
  for (const activity of pending) {
    const members =
      activity.type === "member.joined" && activity.groupId
        ? (
            await prisma.membership.findMany({
              where: { groupId: activity.groupId, leftAt: null },
              select: { personId: true },
            })
          ).map((m) => m.personId)
        : [];
    const recipients = recipientsFor(activity, members);
    if (recipients.length === 0) continue;

    const subscriptions = await prisma.pushSubscription.findMany({
      where: { personId: { in: recipients } },
    });
    for (const sub of subscriptions) {
      const message = messageFor(activity, sub.personId);
      if (!message) continue;
      if (await deliver(sub, message, activity.type)) delivered++;
    }
  }
  return delivered;
}

interface Subscription {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** An hour, then it's dropped: most of these are old news by then. */
const USUAL = { TTL: 60 * 60, urgency: "normal" } as const;
/** About getting into an account: worth waking the phone for, and still worth knowing a day later. */
const ABOUT_AN_ACCOUNT = { TTL: 24 * 60 * 60, urgency: "high" } as const;

/** Sends one notification to one phone; drops the subscription if it's gone. */
async function deliver(
  sub: Subscription,
  message: PushMessage,
  type: string,
  options: typeof USUAL | typeof ABOUT_AN_ACCOUNT = USUAL,
): Promise<boolean> {
  try {
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(message),
      options,
    );
    return true;
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    // 404 and 410: the phone turned notifications off or the app was removed.
    // 401 and 403: it was set up with a key the server no longer has; the
    // phone sets itself up again the next time Divvy opens (refreshPushKey).
    if (status === 404 || status === 410 || status === 401 || status === 403) {
      await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => {});
    } else {
      log.warn("push failed", { status, type });
    }
    return false;
  }
}

/** A report, as its notification needs it, and whether it came from "I can't get in". */
type ReportForPush = { id: string; text: string; signedIn: boolean; cantGetIn?: boolean };

/** What the person who reads reports sees on their phone when one arrives. */
export function messageForReport(report: ReportForPush): PushMessage {
  const text = report.text.replace(/\s+/g, " ").trim();
  return {
    title: report.cantGetIn
      ? "Someone can’t get in"
      : report.signedIn
        ? "Someone sent a report"
        : "Someone not signed in sent a report",
    body: text.length > 120 ? `${text.slice(0, 119)}\u2026` : text,
    url: "/reports",
    tag: `report-${report.id}`,
  };
}

/** Sends a new report to every device of the person who reads them. */
export async function notifyReport(ownerId: string, report: ReportForPush): Promise<number> {
  if (!ensureConfigured()) return 0;
  const subscriptions = await prisma.pushSubscription.findMany({ where: { personId: ownerId } });
  let delivered = 0;
  for (const sub of subscriptions) if (await deliver(sub, messageForReport(report), "report.sent")) delivered++;
  return delivered;
}

/**
 * Tells a person's other devices that a new one has just signed in to their
 * account (OWASP ASVS 2.2.3; the owner chose this on 28 October 2026).
 *
 * Without it, a stranger who got hold of a recovery key or a device-link code
 * could sign in and nobody would know until they looked at "Your devices".
 * Sent to every device with notifications on except the new one, after a
 * recovery key, a passkey or a device link signs in; not on sign-up, which is
 * a person's first device. Tapping it opens the You screen, where the device
 * list is.
 */
export async function notifyNewDevice(personId: string, newSessionId: string, label: string): Promise<number> {
  if (!ensureConfigured()) return 0;
  const subscriptions = await prisma.pushSubscription.findMany({
    where: { personId, sessionId: { not: newSessionId } },
  });
  const message: PushMessage = {
    title: "Divvy was opened on a new device",
    body: `${label}. If that wasn't you, remove it under You, then Your devices.`,
    url: "/account",
    tag: `new-device-${newSessionId}`,
  };
  let delivered = 0;
  for (const sub of subscriptions) if (await deliver(sub, message, "device.added")) delivered++;
  return delivered;
}

/**
 * What the account's own devices are told when a friend's code is typed into a
 * new phone (server/help.ts): once for each code, the second replacing the
 * first. No clock time, since the server doesn't know where the phone is.
 */
export function messageForHelp(requestId: string, state: HelpStateDto): PushMessage {
  const who = state.helpers.join(" and ");
  const wait = state.helpers.length > 1 ? "In an hour" : "In 24 hours";
  return {
    title: `${who} ${state.helpers.length > 1 ? "are" : "is"} helping someone into your account`,
    body: `${state.readyAt ? `${wait}, they can sign in. ` : ""}If that isn’t you, open Divvy and stop it.`,
    url: "/",
    tag: `help-${requestId}`,
  };
}

/** What the friends who read out a code are told when it's over. */
export function messageForHelpers(requestId: string, name: string, outcome: "done" | "stopped"): PushMessage {
  return {
    title: outcome === "done" ? `${name} is back in` : `Getting ${name} back in was stopped`,
    body:
      outcome === "done"
        ? "The code you read out worked."
        : `One of ${name}’s devices stopped it, so it may not have been ${name} who asked you. Call them on a number you already had.`,
    url: "/",
    tag: `help-${requestId}`,
  };
}

/** Sends one of the two above to every device these people have notifications on. */
export async function notifyAboutHelp(personIds: string[], message: PushMessage): Promise<number> {
  if (!ensureConfigured()) return 0;
  const subscriptions = await prisma.pushSubscription.findMany({ where: { personId: { in: personIds } } });
  let delivered = 0;
  for (const sub of subscriptions) if (await deliver(sub, message, "account.help", ABOUT_AN_ACCOUNT)) delivered++;
  return delivered;
}
