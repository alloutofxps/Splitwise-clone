import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hashSecret, normalizeSignInCode } from "@/lib/codes";
import { formatSignInCode } from "@/lib/invite-code";
import { databaseFile as appDatabaseFile } from "../../../prisma/database-url";
import * as letIn from "../../../scripts/let-in.mjs";

/**
 * scripts/let-in.mjs, the emergency way back in (SIGN-IN-PLAN decision 3).
 * It can't import the app, so these check it agrees with the app, and run it
 * against a database built from Divvy's own migrations.
 */

const migrations = path.join(process.cwd(), "prisma", "migrations");
let dir: string;
let db: letIn.Db;
// The SQLite driver the app already has. It comes without types, so only the
// parts the script uses are described (scripts/let-in.d.mts).
const Database = createRequire(import.meta.url)("better-sqlite3") as new (file: string) => letIn.Db;

function person(id: string, name: string, extra: { deletedAt?: number; isGhost?: number; lastSeenAt?: number } = {}) {
  db.prepare(
    `INSERT INTO "Person" (id, displayName, inviteCode, createdAt, updatedAt, lastSeenAt, deletedAt, isGhost)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, name, `me-${id}`, 1790000000000, 1790000000000, extra.lastSeenAt ?? 1790000000000, extra.deletedAt ?? null, extra.isGhost ?? 0);
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "let-in-"));
  db = new Database(path.join(dir, "test.db"));
  for (const name of fs.readdirSync(migrations).filter((entry) => /^\d/.test(entry)).sort()) {
    db.exec(fs.readFileSync(path.join(migrations, name, "migration.sql"), "utf8"));
  }
  person("uma", "Uma Rao", { lastSeenAt: 1795000000000 });
  person("umar", "Umar Khan");
  person("gone", "Uma Gone", { deletedAt: 1795000000000 });
  person("ghost", "Uma Placeholder", { isGhost: 1 });
});

afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("agrees with the app", () => {
  it("makes codes the app reads: eight letters from its alphabet, stored as its hash", () => {
    for (let i = 0; i < 200; i++) {
      const code: string = letIn.makeCode();
      expect(code).toMatch(/^[23456789abcdefghijkmnpqrstuvwxyz]{8}$/);
      expect(normalizeSignInCode(code)).toBe(code);
      expect(letIn.hashCode(code)).toBe(hashSecret(code));
      expect(letIn.showCode(code)).toBe(formatSignInCode(code));
    }
  });

  it("finds the database where the app does", () => {
    for (const url of ["file:./design.db", "file:/data/divvy.db", "file:./dev.db?connection_limit=1"]) {
      expect(letIn.databaseFile(url)).toBe(appDatabaseFile(url));
    }
  });
});

describe("find", () => {
  it("lists real accounts with those letters in the name, most recently used first", () => {
    const found = letIn.find(db, " UMA ");
    expect(found.map((account) => account.id)).toEqual(["uma", "umar"]);
    expect(found[0]).toMatchObject({ name: "Uma Rao", passkeys: 0, recoveryKey: false, signedInDevices: 0, letInBefore: 0 });
  });

  it("says how often friends let them in, and how often that was stopped", () => {
    const ask = (id: string, stoppedAt: number | null, doneAt: number | null) =>
      db.prepare(
        `INSERT INTO "HelpRequest" (id, personId, secretHash, firstHelperId, expiresAt, stoppedAt, doneAt, createdAt) VALUES (?, 'uma', ?, 'umar', 0, ?, ?, 0)`,
      ).run(id, id, stoppedAt, doneAt);
    expect(letIn.find(db, "uma rao")[0]).toMatchObject({ letInByFriends: 0, friendsStopped: 0 });
    ask("ran-out", null, null);
    ask("stopped", 1, null);
    ask("in", null, 1);
    ask("in-again", null, 2);
    expect(letIn.find(db, "uma rao")[0]).toMatchObject({ letInByFriends: 2, friendsStopped: 1 });
    expect(letIn.find(db, "umar")[0]).toMatchObject({ letInByFriends: 0, friendsStopped: 0 });
  });

  it("needs at least two letters", () => {
    expect(() => letIn.find(db, "u")).toThrow(letIn.Usage);
  });
});

describe("make", () => {
  it("makes a 5-minute code and its record, in the app's date format", () => {
    const now = 1796000000000;
    const made = letIn.make(db, "uma", "Uma rang from her new phone; I knew her voice.", now);
    const link = db.prepare(`SELECT * FROM "DeviceLink" WHERE personId = 'uma'`).get() as Record<string, unknown>;
    expect(link.codeHash).toBe(hashSecret(made.code));
    expect(link.expiresAt).toBe(now + 5 * 60_000);
    expect(link.usedAt).toBeNull();
    const record = db.prepare(`SELECT * FROM "LetIn" WHERE id = ?`).get(made.letInId) as Record<string, unknown>;
    expect(record).toMatchObject({ personId: "uma", deviceLinkId: link.id, expiresAt: now + 5 * 60_000, usedAt: null, createdAt: now });
    expect(record.reason).toBe("Uma rang from her new phone; I knew her voice.");
    expect(letIn.find(db, "uma rao")[0].letInBefore).toBe(1);
  });

  it("replaces a code not yet used, but keeps the record of it", () => {
    const first = letIn.make(db, "uma", "First try, she didn't get to it in time.");
    const second = letIn.make(db, "uma", "Second try, on the phone with her.");
    const codes = db.prepare(`SELECT codeHash FROM "DeviceLink" WHERE personId = 'uma'`).all();
    expect(codes).toEqual([{ codeHash: hashSecret(second.code) }]);
    expect(db.prepare(`SELECT count(*) n FROM "LetIn" WHERE personId = 'uma'`).get()).toEqual({ n: 2 });
    expect(first.code).not.toBe(second.code);
  });

  it("won't go without a reason, or for an account that isn't there", () => {
    expect(() => letIn.make(db, "uma", "")).toThrow(/Say why/);
    expect(() => letIn.make(db, "uma", "because")).toThrow(/Say why/);
    expect(() => letIn.make(db, "nobody", "Someone I checked in person.")).toThrow(/no account/);
    expect(() => letIn.make(db, "gone", "Someone I checked in person.")).toThrow(/deleted/);
    expect(() => letIn.make(db, "ghost", "Someone I checked in person.")).toThrow(/deleted/);
    expect(db.prepare(`SELECT count(*) n FROM "LetIn"`).get()).toEqual({ n: 0 });
  });
});

describe("tell", () => {
  const keys = { VAPID_PUBLIC_KEY: "public", VAPID_PRIVATE_KEY: "private" };
  const subscribe = (id: string, endpoint: string) => {
    db.prepare(`INSERT INTO "Session" (id, personId, secretHash, label, createdAt, lastSeenAt) VALUES (?, 'uma', ?, 'Phone', 0, 0)`).run(id, id);
    db.prepare(
      `INSERT INTO "PushSubscription" (id, personId, sessionId, endpoint, p256dh, auth, createdAt) VALUES (?, 'uma', ?, ?, 'k', 'a', 0)`,
    ).run(id, id, endpoint);
  };

  it("tells each device with notifications on, and drops one that has gone", async () => {
    subscribe("laptop", "https://push.example/laptop");
    subscribe("old", "https://push.example/gone");
    const sent: { endpoint: string; message: letIn.Message }[] = [];
    const push = {
      setVapidDetails: () => {},
      sendNotification: (sub: { endpoint: string }, payload: string) => {
        if (sub.endpoint.endsWith("/gone")) return Promise.reject(Object.assign(new Error("gone"), { statusCode: 410 }));
        sent.push({ endpoint: sub.endpoint, message: JSON.parse(payload) as letIn.Message });
        return Promise.resolve();
      },
    };
    expect(await letIn.tell(db, "uma", "r1", keys, push)).toBe(1);
    expect(sent).toEqual([{ endpoint: "https://push.example/laptop", message: letIn.messageFor("r1") }]);
    expect(sent[0].message.title).toBe("A sign-in code was made for your account");
    expect(db.prepare(`SELECT id FROM "PushSubscription"`).all()).toEqual([{ id: "laptop" }]);
  });

  it("says so when this server can't send notifications", async () => {
    expect(await letIn.tell(db, "uma", "r1", {})).toBeNull();
  });
});

describe("running it", () => {
  it("prints the code once, and how to use it", async () => {
    const lines: string[] = [];
    const env = { DATABASE_URL: `file:${path.join(dir, "test.db")}` };
    await letIn.main(["make", "uma", "Uma, checked on a video call."], env, (line) => lines.push(line));
    const text = lines.join("\n");
    const code = /^ {4}([a-z0-9]{4}-[a-z0-9]{4})$/m.exec(text)?.[1];
    expect(code).toBeTruthy();
    expect(text).toContain("Sign in with a code");
    expect(text).toContain("This server can't send notifications");
    const stored = db.prepare(`SELECT codeHash FROM "DeviceLink" WHERE personId = 'uma'`).get() as { codeHash: string };
    expect(stored.codeHash).toBe(hashSecret(normalizeSignInCode(code!)));
  });

  it("explains itself when it's run without the right words", async () => {
    await expect(letIn.main([], {}, () => {})).rejects.toThrow(/LET-IN.md/);
    await expect(letIn.main(["find", "uma"], {}, () => {})).rejects.toThrow(/DATABASE_URL/);
  });
});
