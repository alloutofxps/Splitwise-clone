/**
 * Lets someone back into Divvy who has lost every way in: no recovery key, no
 * passkey and no signed-in device (SIGN-IN-PLAN decision 3). LET-IN.md is the
 * step by step, and says when this may be run. Read it first.
 *
 * It runs on the server, inside Divvy's container, as the app's own user:
 *
 *   railway ssh -s Divvy -e production -- gosu node node scripts/let-in.mjs find "uma"
 *   railway ssh -s Divvy -e production -- gosu node node scripts/let-in.mjs make <account id> "<why>"
 *
 * find  Read only. The accounts whose name has those letters in it, with what
 *       tells them apart: groups, when made and last used, and how they could
 *       otherwise get back in.
 * make  A one-time sign-in code for that account, good for 5 minutes, to be
 *       typed into "Sign in with a code". It replaces any code not yet used,
 *       tells the account's devices that have notifications on, and keeps a
 *       record (the LetIn table) with the reason given. Prints the code once;
 *       only its SHA-256 is stored, like every other sign-in code.
 *
 * Plain JavaScript using only what the container has (the SQLite driver and
 * web-push): the image carries the built app, not its source. The few things
 * it shares with the app (the code's letters, how a code is stored, where the
 * database is) are checked against the app's own by
 * src/server/__tests__/let-in.test.ts.
 */
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);

/** As `SUFFIX_ALPHABET` in src/lib/codes.ts: no 0/o or 1/l/i to misread. */
export const CODE_LETTERS = "23456789abcdefghijkmnpqrstuvwxyz";
/** As `LINK_TTL_SECONDS` in src/app/api/identity/link/route.ts. */
export const CODE_MINUTES = 5;

/** Eight letters picked evenly, as `generateSignInCode` does. */
export function makeCode() {
  const limit = Math.floor(0xffffffff / CODE_LETTERS.length) * CODE_LETTERS.length;
  let code = "";
  while (code.length < 8) {
    const value = randomBytes(4).readUInt32BE(0);
    if (value < limit) code += CODE_LETTERS[value % CODE_LETTERS.length];
  }
  return code;
}

/** How a code is stored, as `hashSecret`: only this, never the code. */
export const hashCode = (code) => createHash("sha256").update(code).digest("hex");

/** "k7fq-m2xp", as `formatSignInCode`. */
export const showCode = (code) => (code.match(/.{1,4}/g) ?? []).join("-");

/** The SQLite file, as prisma/database-url.ts finds it. */
export function databaseFile(url, cwd = process.cwd()) {
  const file = url.replace(/^file:/, "").split("?")[0];
  if (file === ":memory:" || path.isAbsolute(file)) return file;
  return path.join(cwd, "prisma", file);
}

const newId = () => `c${randomBytes(12).toString("hex")}`;

const day = (ms) =>
  ms == null ? "never" : new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** A mistake in what was typed: said plainly, with no stack trace. */
export class Usage extends Error {}

/** The accounts whose name has `words` in it, newest use first. Reads only. */
export function find(db, words) {
  const needle = String(words ?? "").trim().toLowerCase();
  if (needle.length < 2) throw new Usage("Give at least two letters of their name.");
  const people = db
    .prepare(
      `SELECT id, displayName, createdAt, lastSeenAt FROM "Person"
       WHERE deletedAt IS NULL AND isGhost = 0 AND instr(lower(displayName), ?) > 0
       ORDER BY lastSeenAt DESC LIMIT 20`,
    )
    .all(needle);
  const groups = db.prepare(
    `SELECT g.name FROM "Membership" m JOIN "Group" g ON g.id = m.groupId
     WHERE m.personId = ? AND m.leftAt IS NULL ORDER BY g.name`,
  );
  const count = (sql) => db.prepare(sql);
  const passkeys = count(`SELECT count(*) n FROM "Credential" WHERE personId = ? AND kind = 'passkey'`);
  const keys = count(`SELECT count(*) n FROM "Credential" WHERE personId = ? AND kind = 'recovery'`);
  const devices = count(`SELECT count(*) n FROM "Session" WHERE personId = ?`);
  const before = count(`SELECT count(*) n FROM "LetIn" WHERE personId = ?`);
  const byFriends = count(`SELECT count(*) n FROM "HelpRequest" WHERE personId = ? AND doneAt IS NOT NULL`);
  const stopped = count(`SELECT count(*) n FROM "HelpRequest" WHERE personId = ? AND stoppedAt IS NOT NULL`);
  return people.map((person) => ({
    id: person.id,
    name: person.displayName,
    made: day(person.createdAt),
    lastUsed: day(person.lastSeenAt),
    groups: groups.all(person.id).map((row) => row.name),
    passkeys: passkeys.get(person.id).n,
    recoveryKey: keys.get(person.id).n > 0,
    signedInDevices: devices.get(person.id).n,
    letInBefore: before.get(person.id).n,
    letInByFriends: byFriends.get(person.id).n,
    friendsStopped: stopped.get(person.id).n,
  }));
}

/**
 * A one-time code for `personId`, and its record. One transaction, so there is
 * never a code without a record or the other way round.
 */
export function make(db, personId, reason, now = Date.now()) {
  const why = String(reason ?? "").trim();
  if (why.length < 10) {
    throw new Usage("Say why, in a few words: who asked, and how you checked it was them.");
  }
  const person = db
    .prepare(`SELECT id, displayName, deletedAt, isGhost FROM "Person" WHERE id = ?`)
    .get(String(personId ?? "").trim());
  if (!person) throw new Usage("There's no account with that id. Use find first, and copy the id it shows.");
  if (person.deletedAt != null || person.isGhost) throw new Usage("That account was deleted, or isn't a real account.");

  const code = makeCode();
  const expiresAt = now + CODE_MINUTES * 60_000;
  const deviceLinkId = newId();
  const letInId = newId();
  db.transaction(() => {
    // One live code per person, as when it's made in the app.
    db.prepare(`DELETE FROM "DeviceLink" WHERE personId = ? AND usedAt IS NULL`).run(person.id);
    db.prepare(
      `INSERT INTO "DeviceLink" (id, personId, codeHash, expiresAt, usedAt, createdAt) VALUES (?, ?, ?, ?, NULL, ?)`,
    ).run(deviceLinkId, person.id, hashCode(code), expiresAt, now);
    db.prepare(
      `INSERT INTO "LetIn" (id, personId, reason, deviceLinkId, expiresAt, usedAt, createdAt) VALUES (?, ?, ?, ?, ?, NULL, ?)`,
    ).run(letInId, person.id, why, deviceLinkId, expiresAt, now);
  })();
  return { code, expiresAt, letInId, personId: person.id, name: person.displayName };
}

/** What the person's devices are told when a code is made for them. */
export function messageFor(letInId) {
  return {
    title: "A sign-in code was made for your account",
    // In the words of "Divvy was opened on a new device" (src/server/push.ts),
    // which follows when the code is used.
    body: "Someone asked us to let them back in. If that wasn’t you, tell us under You, then Something wrong?",
    url: "/account",
    tag: `let-in-${letInId}`,
  };
}

/**
 * Tells every device of theirs that has notifications on. Returns how many
 * were told, or null when this server has no notification keys.
 */
export async function tell(db, personId, letInId, env = process.env, webpush = null) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return null;
  webpush ??= require("web-push");
  webpush.setVapidDetails(
    env.VAPID_SUBJECT || env.DIVVY_ORIGIN || "mailto:divvy@localhost",
    env.VAPID_PUBLIC_KEY,
    env.VAPID_PRIVATE_KEY,
  );
  const subscriptions = db.prepare(`SELECT id, endpoint, p256dh, auth FROM "PushSubscription" WHERE personId = ?`).all(personId);
  let told = 0;
  for (const sub of subscriptions) {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(messageFor(letInId)),
        { TTL: 60 * 60, urgency: "high" },
      );
      told++;
    } catch (error) {
      // As in src/server/push.ts: a phone that turned them off, or an old key.
      if ([401, 403, 404, 410].includes(error?.statusCode)) {
        db.prepare(`DELETE FROM "PushSubscription" WHERE id = ?`).run(sub.id);
      }
    }
  }
  return told;
}

const HELP = `Lets someone back into Divvy. Read LET-IN.md before using it.

  node scripts/let-in.mjs find <part of their name>
  node scripts/let-in.mjs make <account id> "<who asked, and how you checked it was them>"`;

const times = (n) => (n === 0 ? "never" : `${n} time${n === 1 ? "" : "s"}`);

function describe(account) {
  const ways = [
    account.passkeys ? `${account.passkeys} passkey${account.passkeys === 1 ? "" : "s"}` : "no passkey",
    account.recoveryKey ? "a recovery key" : "no recovery key",
    `signed in on ${account.signedInDevices} device${account.signedInDevices === 1 ? "" : "s"}`,
  ];
  return [
    account.name,
    `  id: ${account.id}`,
    `  made ${account.made}, last used ${account.lastUsed}`,
    `  groups: ${account.groups.length ? account.groups.join(", ") : "none"}`,
    `  ${ways.join(", ")}`,
    `  let in this way before: ${times(account.letInBefore)}`,
    `  let in by friends: ${times(account.letInByFriends)}${account.friendsStopped ? `, and stopped by one of their devices ${times(account.friendsStopped)}` : ""}`,
  ].join("\n");
}

export async function main(args, env = process.env, out = console.log) {
  const [command, ...rest] = args;
  if (command !== "find" && command !== "make") throw new Usage(HELP);
  if (!env.DATABASE_URL) throw new Usage("DATABASE_URL isn't set. On Divvy's server it always is: run this there (LET-IN.md).");
  const Database = require("better-sqlite3");
  const file = databaseFile(env.DATABASE_URL);
  // Run as root beside an app that isn't, SQLite can leave files the app can
  // no longer write to. So run as whoever owns the database: the entrypoint
  // gives it to the node user, unless the platform wouldn't allow that.
  const owner = fs.statSync(file, { throwIfNoEntry: false })?.uid;
  if (process.getuid?.() === 0 && owner !== undefined && owner !== 0) {
    throw new Usage("Run this as the app's own user: put gosu node before node (LET-IN.md).");
  }

  if (command === "find") {
    const db = new Database(file, { readonly: true, fileMustExist: true });
    try {
      const words = rest.join(" ");
      const accounts = find(db, words);
      if (accounts.length === 0) {
        out(`No account has "${words.trim()}" in its name. Try fewer letters, or another name they might use.`);
        return;
      }
      out(`${accounts.length} account${accounts.length === 1 ? "" : "s"} with "${words.trim()}" in the name:\n`);
      out(accounts.map(describe).join("\n\n"));
    } finally {
      db.close();
    }
    return;
  }

  const [personId, ...why] = rest;
  const db = new Database(file, { fileMustExist: true, timeout: 10_000 });
  try {
    const made = make(db, personId, why.join(" "));
    const told = await tell(db, made.personId, made.letInId, env);
    const until = new Date(made.expiresAt).toISOString().slice(11, 16);
    out(
      [
        `A sign-in code for ${made.name}:`,
        "",
        `    ${showCode(made.code)}`,
        "",
        `It works once, for the next ${CODE_MINUTES} minutes (until ${until} UTC).`,
        `Tell them: open Divvy and tap "Sign in with a code", then type it in.`,
        `If they don't see that button, they tap "I already use Divvy" first.`,
        "",
        told === null
          ? "This server can't send notifications, so their devices weren't told."
          : told === 0
            ? "None of their devices has notifications on, so none was told."
            : `Told ${told} of their device${told === 1 ? "" : "s"} that a code was made.`,
        `Recorded as ${made.letInId}.`,
      ].join("\n"),
    );
  } finally {
    db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Usage ? error.message : error);
    process.exitCode = 1;
  });
}
