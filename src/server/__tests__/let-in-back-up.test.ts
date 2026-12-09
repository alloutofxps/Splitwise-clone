import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../../../scripts/let-in.mjs";
import { wayBack } from "../way-back";

/**
 * Someone let back in with a code made on the server (scripts/let-in.mjs,
 * LET-IN.md) had lost their recovery key, or they'd have used it. Once the
 * code is used, Home asks them to back up their account again, as it does
 * after friends help them in (help.test.ts). On a database built from Divvy's
 * own migrations.
 */

const DAY = 86_400_000;

let dir: string;
let prisma: typeof import("@/lib/db").prisma;
let deviceLink: typeof import("../device-link");
let combine: typeof import("../combine");

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "let-in-back-up-"));
  const file = path.join(dir, "test.db");
  const Database = createRequire(import.meta.url)("better-sqlite3") as new (file: string) => Db;
  const db = new Database(file);
  const migrations = path.join(process.cwd(), "prisma", "migrations");
  for (const name of fs.readdirSync(migrations).filter((entry) => /^\d/.test(entry)).sort()) {
    db.exec(fs.readFileSync(path.join(migrations, name, "migration.sql"), "utf8"));
  }
  db.close();
  process.env.DATABASE_URL = `file:${file}`;
  ({ prisma } = await import("@/lib/db"));
  deviceLink = await import("../device-link");
  combine = await import("../combine");
});

afterAll(async () => {
  await prisma.$disconnect();
  fs.rmSync(dir, { recursive: true, force: true });
});

const ago = (ms: number) => new Date(Date.now() - ms);
const wayBackOf = async (personId: string) => wayBack(await prisma.credential.findMany({ where: { personId } }));

/** A recovery key whose owner showed it works a day ago. */
const checkedKey = (personId: string) =>
  prisma.credential.create({
    data: { personId, kind: "recovery", label: "Recovery key", secretHash: `${personId}-key`, checkedAt: ago(DAY), lastUsedAt: ago(DAY) },
  });

/** A sign-in code for this person, made on the server by let-in.mjs when `letIn`, or by Add another device when not. */
async function code(personId: string, { letIn }: { letIn: boolean }) {
  const link = await prisma.deviceLink.create({
    data: { personId, codeHash: `${personId}-${Math.random()}`, expiresAt: new Date(Date.now() + 5 * 60_000) },
  });
  if (letIn) {
    await prisma.letIn.create({ data: { personId, deviceLinkId: link.id, reason: "Checked on a video call.", expiresAt: link.expiresAt } });
  }
  return link;
}

const spend = (link: { id: string; personId: string }) => prisma.$transaction((tx) => deviceLink.spendLetIn(tx, link));

beforeEach(async () => {
  await prisma.person.deleteMany();
  for (const id of ["uma", "ravi"]) {
    await prisma.person.create({ data: { id, displayName: id, inviteCode: `me-${id}` } });
    await checkedKey(id);
  }
});

describe("a code made on the server, once used", () => {
  it("asks them to back up their account again, whatever their key showed before", async () => {
    const link = await code("uma", { letIn: true });
    expect(await wayBackOf("uma")).toBe("safe");
    await spend(link);
    expect(await wayBackOf("uma")).toBe("check-key");
    expect((await prisma.letIn.findFirstOrThrow({ where: { personId: "uma" } })).usedAt).toBeInstanceOf(Date);
  });

  it("leaves everyone else as they were", async () => {
    await spend(await code("uma", { letIn: true }));
    expect(await wayBackOf("ravi")).toBe("safe");
  });

  it("but a code they made themselves with Add another device changes nothing", async () => {
    await spend(await code("uma", { letIn: false }));
    expect(await wayBackOf("uma")).toBe("safe");
  });

  it("and a passkey backed up to their Apple or Google account still counts", async () => {
    await prisma.credential.create({
      data: { personId: "uma", kind: "passkey", label: "iPhone", externalId: "uma-passkey", publicKey: Buffer.from("k"), backedUp: true },
    });
    await spend(await code("uma", { letIn: true }));
    expect(await wayBackOf("uma")).toBe("safe");
  });

  it("does the same when it's used to combine two accounts", async () => {
    // Ravi is signed in on a new account with no backup yet, and uses the
    // code made for his old one to bring it across.
    await prisma.person.create({ data: { id: "ravi-new", displayName: "Ravi", inviteCode: "me-ravi-new" } });
    const link = await code("ravi", { letIn: true });
    await combine.combineAccounts("ravi-new", "ravi", link.id);
    expect(await prisma.credential.count({ where: { personId: "ravi-new", kind: "recovery" } })).toBe(1);
    expect(await wayBackOf("ravi-new")).toBe("check-key");
    expect((await prisma.letIn.findFirstOrThrow({ where: { personId: "ravi-new" } })).usedAt).toBeInstanceOf(Date);
  });
});
