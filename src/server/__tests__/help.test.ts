import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashSecret } from "@/lib/codes";
import type { Db } from "../../../scripts/let-in.mjs";
import { wayBack } from "../way-back";

/**
 * Friends helping someone back in (FRIENDS-PLAN.md section 4), one rule at a
 * time, on a database built from Divvy's own migrations with the clock moved
 * by hand. Sam is the one locked out; Priya and Ravi share a flat group with
 * him, joined long ago.
 */

const DAY = 86_400_000;
const HOUR = 3_600_000;
const MINUTE = 60_000;
const NOW = new Date("2026-12-08T12:00:00Z");
const at = (ms: number) => new Date(NOW.getTime() + ms);

let dir: string;
let prisma: typeof import("@/lib/db").prisma;
let help: typeof import("../help");
let merge: typeof import("../merge");
let combine: typeof import("../combine");

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "help-"));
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
  help = await import("../help");
  merge = await import("../merge");
  combine = await import("../combine");
});

afterAll(async () => {
  await prisma.$disconnect();
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// The cast

const person = (id: string, extra: object = {}) =>
  prisma.person.create({ data: { id, displayName: id[0].toUpperCase() + id.slice(1), inviteCode: `me-${id}`, ...extra } });

/** Puts someone in a group `days` ago. They did something there then, unless `quiet`. */
async function join(groupId: string, personId: string, days: number, { quiet = false, ...extra }: { quiet?: boolean; [key: string]: unknown } = {}) {
  await prisma.membership.create({ data: { groupId, personId, joinedAt: at(-days * DAY), ...extra } });
  if (!quiet) await prisma.activity.create({ data: { groupId, actorPersonId: personId, type: "member.joined", createdAt: at(-days * DAY) } });
}
const group = (id: string) => prisma.group.create({ data: { id, name: id, inviteCode: id } });
const leave = (groupId: string, personId: string, when: Date) =>
  prisma.membership.update({ where: { groupId_personId: { groupId, personId } }, data: { leftAt: when } });
const sinceOf = async (groupId: string, personId: string) =>
  (await prisma.membership.findUniqueOrThrow({ where: { groupId_personId: { groupId, personId } } })).presentSince;

const able = async (now = NOW) => (await help.helpersFor(prisma, "sam", now)).able.sort();
const codeFrom = async (helper: string, now = NOW, who = "sam") => (await help.makeHelpCode(helper, who, now)).code;

/** Both codes typed in at NOW: the request, and the new phone's secret. */
async function bothCodes() {
  const first = await help.typeHelpCode(await codeFrom("priya"), undefined, NOW);
  const second = await help.typeHelpCode(await codeFrom("ravi"), first.secret, NOW);
  return { secret: first.secret!, requestId: first.requestId, first, second };
}

beforeEach(async () => {
  await prisma.group.deleteMany();
  await prisma.person.deleteMany();
  for (const id of ["sam", "priya", "ravi"]) await person(id);
  await group("flat");
  for (const id of ["sam", "priya", "ravi"]) await join("flat", id, 100);
});

// ---------------------------------------------------------------------------

describe("who can help", () => {
  it("is everyone in a group together for 30 days, and not Sam himself", async () => {
    expect(await able()).toEqual(["priya", "ravi"]);
    await expect(help.makeHelpCode("sam", "sam", NOW)).rejects.toThrow(/in a group together for 30 days/);
  });

  it("starts at 30 days, not 29", async () => {
    await person("tess");
    await join("flat", "tess", 29);
    expect(await able()).not.toContain("tess");
    await expect(help.makeHelpCode("tess", "sam", NOW)).rejects.toThrow(/30 days/);
    expect(await able(at(DAY))).toContain("tess");
  });

  it("counts Sam's own 30 days too", async () => {
    await person("uma");
    await group("new");
    await join("new", "uma", 100);
    await join("new", "sam", 29);
    expect(await able()).not.toContain("uma");
    expect(await able(at(DAY))).toContain("uma");
  });

  it("leaves out anyone who left, a placeholder, a deleted account and a stranger", async () => {
    await person("ghost", { isGhost: true });
    await person("gone", { deletedAt: NOW });
    await person("stranger");
    await join("flat", "ghost", 100);
    await join("flat", "gone", 100);
    await leave("flat", "ravi", at(-HOUR));
    expect(await able()).toEqual(["priya"]);
    // A stranger gets the same answer about Sam as about nobody at all.
    const about = (id: string) => help.makeHelpCode("stranger", id, NOW).catch((error: Error) => `${error.name}: ${error.message}`);
    expect(await about("sam")).toBe(await about("nobody"));
    expect(await about("sam")).toMatch(/^ForbiddenError/);
  });

  it("doesn't count a group Sam was only put in by someone else", async () => {
    for (const id of ["eve", "mal"]) await person(id);
    await group("trap");
    for (const id of ["eve", "mal"]) await join("trap", id, 40);
    await join("trap", "sam", 40, { quiet: true });
    expect(await able()).toEqual(["priya", "ravi"]);
    // Leaving it isn't taking part, nor is anything from before he was put back.
    await prisma.activity.create({ data: { groupId: "trap", actorPersonId: "sam", type: "member.left", createdAt: at(-35 * DAY) } });
    expect(await able()).toEqual(["priya", "ravi"]);
    await prisma.activity.create({ data: { groupId: "trap", actorPersonId: "sam", type: "comment.created", createdAt: at(-41 * DAY) } });
    expect(await able()).toEqual(["priya", "ravi"]);
    await prisma.activity.create({ data: { groupId: "trap", actorPersonId: "sam", type: "expense.created", createdAt: at(-DAY) } });
    expect(await able()).toEqual(["eve", "mal", "priya", "ravi"]);
  });

  it("starts the 30 days again for someone who rejoined", async () => {
    await prisma.membership.update({
      where: { groupId_personId: { groupId: "flat", personId: "ravi" } },
      data: { presentSince: at(-3 * DAY) },
    });
    expect(await able()).toEqual(["priya"]);
    expect(await able(at(27 * DAY))).toEqual(["priya", "ravi"]);
  });

  it("starts them when someone claims a placeholder, however old it is", async () => {
    await person("pat", { isGhost: true });
    await person("eve");
    await join("flat", "pat", 100, { quiet: true });
    await merge.absorbGhost("pat", "eve");
    const row = await prisma.membership.findUniqueOrThrow({ where: { groupId_personId: { groupId: "flat", personId: "eve" } } });
    expect(row.joinedAt).toEqual(at(-100 * DAY));
    expect(Date.now() - row.presentSince!.getTime()).toBeLessThan(MINUTE);
    expect((await help.helpersFor(prisma, "sam", new Date())).known).not.toContain("eve");
  });

  it("keeps a member's own date when they claim an older placeholder", async () => {
    await person("pat", { isGhost: true });
    await person("eve");
    await join("flat", "pat", 100, { quiet: true });
    await join("flat", "eve", 5);
    await merge.absorbGhost("pat", "eve");
    expect(await sinceOf("flat", "eve")).toEqual(at(-5 * DAY));
    expect(await able()).not.toContain("eve");
  });

  it("starts them again for someone who'd left and is back through a placeholder", async () => {
    await person("pat", { isGhost: true });
    await person("eve");
    await join("flat", "pat", 100, { quiet: true });
    await join("flat", "eve", 90, { leftAt: at(-60 * DAY) });
    await merge.absorbGhost("pat", "eve");
    expect(Date.now() - (await sinceOf("flat", "eve"))!.getTime()).toBeLessThan(MINUTE);
  });
});

describe("codes", () => {
  it("are kept only as a fingerprint and last 15 minutes", async () => {
    const { code, expiresAt } = await help.makeHelpCode("priya", "sam", NOW);
    expect(code).toMatch(/^[0-9]{9}$/);
    expect(expiresAt).toEqual(at(15 * MINUTE));
    expect(await prisma.helpCode.findFirst()).toMatchObject({ codeHash: hashSecret(code), helperId: "priya", personId: "sam", usedAt: null });
    await expect(help.typeHelpCode(code, undefined, at(15 * MINUTE))).rejects.toThrow(/run out/);
  });

  it("can be typed the way they're read out", async () => {
    const code = await codeFrom("priya");
    const typed = await help.typeHelpCode(` ${code.slice(0, 3)}-${code.slice(3, 6)} ${code.slice(6)} `, undefined, NOW);
    expect(typed.state.helpers).toEqual(["Priya"]);
  });

  it("can be typed in Arabic or Persian digits", async () => {
    const inDigitsFrom = (zero: number, code: string) => code.replace(/[0-9]/g, (digit) => String.fromCharCode(zero + Number(digit)));
    const first = await help.typeHelpCode(inDigitsFrom(0x660, await codeFrom("priya")), undefined, NOW);
    const second = await help.typeHelpCode(inDigitsFrom(0x6f0, await codeFrom("ravi")), first.secret, NOW);
    expect(second.state.helpers).toEqual(["Priya", "Ravi"]);
  });

  it("work once, and a made-up one doesn't", async () => {
    const code = await codeFrom("priya");
    await help.typeHelpCode(code, undefined, NOW);
    await expect(help.typeHelpCode(code, undefined, NOW)).rejects.toThrow(/already been used/);
    await expect(help.typeHelpCode("no such code", undefined, NOW)).rejects.toThrow(/doesn't work/);
  });

  it("are replaced by the next one from the same friend", async () => {
    const old = await codeFrom("priya");
    const next = await codeFrom("priya", at(MINUTE));
    await expect(help.typeHelpCode(old, undefined, at(MINUTE))).rejects.toThrow(/run out/);
    expect((await help.typeHelpCode(next, undefined, at(MINUTE))).state.status).toBe("second");
  });

  it("stop at three a day from one friend", async () => {
    for (let i = 0; i < 3; i++) await codeFrom("priya", at(i * HOUR));
    const refused = await help.makeHelpCode("priya", "sam", at(3 * HOUR)).catch((error: Error) => error);
    expect(refused).toMatchObject({ name: "RateLimitError", retryAfterSeconds: 21 * 3600 });
    await codeFrom("ravi", at(3 * HOUR));
    await codeFrom("priya", at(DAY));
  });

  it("stop working if the friend leaves the group before it's typed in", async () => {
    const code = await codeFrom("priya");
    await leave("flat", "priya", NOW);
    await expect(help.typeHelpCode(code, undefined, NOW)).rejects.toThrow(/Priya can't help you any more/);
  });
});

describe("two codes", () => {
  it("let the new phone in an hour after the second, once", async () => {
    const { secret, first, second } = await bothCodes();
    expect(first.state).toMatchObject({ status: "second", name: "Sam", helpers: ["Priya"], readyAt: null, expiresAt: at(2 * DAY).toISOString() });
    expect(second.secret).toBeUndefined();
    expect(second.state).toMatchObject({ status: "waiting", helpers: ["Priya", "Ravi"], readyAt: at(HOUR).toISOString(), expiresAt: at(HOUR + DAY).toISOString() });

    await expect(help.claimHelp(secret, at(HOUR - 1))).rejects.toThrow(/not time yet/);
    expect((await help.helpState(secret, at(HOUR))).status).toBe("ready");
    const claims = await Promise.allSettled([help.claimHelp(secret, at(HOUR)), help.claimHelp(secret, at(HOUR))]);
    expect(claims.map((claim) => claim.status).sort()).toEqual(["fulfilled", "rejected"]);
    const won = claims.find((claim) => claim.status === "fulfilled");
    expect(won?.value).toMatchObject({ person: { id: "sam" }, helperIds: ["priya", "ravi"] });
    await expect(help.claimHelp(secret, at(2 * HOUR))).rejects.toThrow(/already signed in/);
    expect((await help.helpState(secret, at(2 * HOUR))).status).toBe("done");
  });

  it("leave Sam asked to back up his account again, since his key is lost", async () => {
    await prisma.credential.create({ data: { personId: "sam", kind: "recovery", label: "Recovery key", secretHash: "sam-key", checkedAt: at(-DAY), lastUsedAt: at(-DAY) } });
    await prisma.credential.create({ data: { personId: "priya", kind: "recovery", label: "Recovery key", secretHash: "priya-key", checkedAt: at(-DAY) } });
    const wayBackOf = async (personId: string) => wayBack(await prisma.credential.findMany({ where: { personId } }));
    const { secret } = await bothCodes();
    expect(await wayBackOf("sam")).toBe("safe");
    await help.claimHelp(secret, at(HOUR));
    expect(await wayBackOf("sam")).toBe("check-key");
    expect(await wayBackOf("priya")).toBe("safe");
  });

  it("need both, and only the phone they were typed into gets in", async () => {
    const { secret } = await help.typeHelpCode(await codeFrom("priya"), undefined, NOW);
    await expect(help.claimHelp(secret!, at(DAY))).rejects.toThrow(/one more person/);
    await expect(help.claimHelp("dvy_someone-else", at(DAY))).rejects.toThrow(/no longer here/);
    await expect(help.helpState("dvy_someone-else", NOW)).rejects.toThrow(/no longer here/);
    expect(await prisma.helpRequest.findFirst()).toMatchObject({ secretHash: hashSecret(secret!) });
  });

  it("can't both come from one friend, and the refused code isn't used up", async () => {
    const { secret } = await help.typeHelpCode(await codeFrom("priya"), undefined, NOW);
    const again = await codeFrom("priya");
    await expect(help.typeHelpCode(again, secret, NOW)).rejects.toThrow(/another code from Priya/);
    expect(await prisma.helpCode.findUnique({ where: { codeHash: hashSecret(again) } })).toMatchObject({ usedAt: null });
  });

  it("have to be for the same account", async () => {
    const { secret } = await help.typeHelpCode(await codeFrom("priya"), undefined, NOW);
    const forPriya = await codeFrom("ravi", NOW, "priya");
    await expect(help.typeHelpCode(forPriya, secret, NOW)).rejects.toThrow(/different account/);
    expect(await prisma.helpCode.findUnique({ where: { codeHash: hashSecret(forPriya) } })).toMatchObject({ usedAt: null });
  });

  it("are enough: a third isn't taken", async () => {
    const { secret } = await bothCodes();
    await person("tess");
    await join("flat", "tess", 50);
    await expect(help.typeHelpCode(await codeFrom("tess"), secret, NOW)).rejects.toThrow(/don't need another/);
  });

  it("run out: 48 hours without the second, or a day after it was ready", async () => {
    const { secret } = await help.typeHelpCode(await codeFrom("priya"), undefined, NOW);
    expect((await help.helpState(secret!, at(2 * DAY - 1))).status).toBe("second");
    expect((await help.helpState(secret!, at(2 * DAY))).status).toBe("over");
    // A code after that starts again rather than finishing the old one.
    const fresh = await help.typeHelpCode(await codeFrom("ravi", at(2 * DAY)), secret, at(2 * DAY));
    expect(fresh.secret).toBeDefined();
    expect(fresh.state).toMatchObject({ status: "second", helpers: ["Ravi"] });

    const done = await help.typeHelpCode(await codeFrom("priya", at(2 * DAY)), fresh.secret, at(2 * DAY));
    expect(done.state.status).toBe("waiting");
    await expect(help.claimHelp(fresh.secret!, at(3 * DAY + HOUR))).rejects.toThrow(/ran out/);
  });

  it("starting again on another phone ends the first request", async () => {
    const first = await help.typeHelpCode(await codeFrom("priya"), undefined, NOW);
    const other = await help.typeHelpCode(await codeFrom("ravi"), undefined, NOW);
    expect((await help.helpState(first.secret!, NOW)).status).toBe("over");
    expect((await help.helpState(other.secret!, NOW)).status).toBe("second");
  });
});

describe("one code", () => {
  beforeEach(async () => {
    await prisma.membership.delete({ where: { groupId_personId: { groupId: "flat", personId: "ravi" } } });
  });

  it("is enough when only one person could help, after 24 hours", async () => {
    const { state, secret } = await help.typeHelpCode(await codeFrom("priya"), undefined, NOW);
    expect(state).toMatchObject({ status: "waiting", readyAt: at(DAY).toISOString(), expiresAt: at(2 * DAY).toISOString() });
    await expect(help.claimHelp(secret!, at(DAY - 1))).rejects.toThrow(/not time yet/);
    expect((await help.claimHelp(secret!, at(DAY))).helperIds).toEqual(["priya"]);
  });

  it("isn't enough while Sam needs two, and the friend is told before making one", async () => {
    const code = await codeFrom("priya");
    await prisma.person.update({ where: { id: "sam" }, data: { twoHelpersUntil: at(DAY) } });
    await expect(help.makeHelpCode("priya", "sam", NOW)).rejects.toThrow(/takes two people to help Sam/);
    await expect(help.typeHelpCode(code, undefined, NOW)).rejects.toThrow(/takes two people/);
    expect(await prisma.helpRequest.count()).toBe(0);
    expect((await help.makeHelpCode("priya", "sam", at(DAY))).code).toBeTruthy();
  });
});

describe("clearing the others away", () => {
  const until = async (id: string) => (await prisma.person.findUniqueOrThrow({ where: { id } })).twoHelpersUntil;

  it("makes everyone else in the group need two people for 30 days", async () => {
    await help.othersNeedTwoHelpers("flat", "ravi", NOW);
    expect(await until("sam")).toEqual(at(30 * DAY));
    expect(await until("priya")).toEqual(at(30 * DAY));
    expect(await until("ravi")).toBeNull();
    await prisma.membership.delete({ where: { groupId_personId: { groupId: "flat", personId: "priya" } } });
    await expect(help.makeHelpCode("ravi", "sam", at(29 * DAY))).rejects.toThrow(/takes two people/);
    expect((await help.typeHelpCode(await codeFrom("ravi", at(30 * DAY)), undefined, at(30 * DAY))).state.status).toBe("waiting");
  });

  it("changes nothing with only one other real person in it", async () => {
    await person("pat", { isGhost: true });
    await join("flat", "pat", 100, { quiet: true });
    await leave("flat", "priya", at(-60 * DAY));
    await help.othersNeedTwoHelpers("flat", "ravi", NOW);
    expect(await until("sam")).toBeNull();
    expect(await until("pat")).toBeNull();
  });
});

describe("Stop it", () => {
  it("ends the request right up to signing in, and tells who helped", async () => {
    const { secret, requestId } = await bothCodes();
    expect(await help.stopHelp("sam", at(HOUR))).toEqual({ requestId, helperIds: ["priya", "ravi"] });
    await expect(help.claimHelp(secret, at(HOUR))).rejects.toThrow(/stopped this/);
    expect((await help.helpState(secret, at(HOUR))).status).toBe("stopped");
    expect(await help.stopHelp("sam", at(HOUR))).toBeNull();
  });

  it("ends codes not typed in yet, and keeps friends out for 7 days", async () => {
    const { secret } = await help.typeHelpCode(await codeFrom("priya"), undefined, NOW);
    const waiting = await codeFrom("ravi");
    await help.stopHelp("sam", at(MINUTE));
    await expect(help.typeHelpCode(waiting, secret, at(MINUTE))).rejects.toThrow(/run out/);
    await expect(help.makeHelpCode("ravi", "sam", at(7 * DAY))).rejects.toThrow(/stopped this in the last 7 days/);
    expect((await help.makeHelpCode("ravi", "sam", at(7 * DAY + MINUTE))).code).toBeTruthy();
  });

  it("only stops your own", async () => {
    const { secret } = await bothCodes();
    expect(await help.stopHelp("priya", NOW)).toBeNull();
    expect((await help.helpState(secret, NOW)).status).toBe("waiting");
  });

  it("does nothing once the new phone is in", async () => {
    const { secret } = await bothCodes();
    await help.claimHelp(secret, at(HOUR));
    expect(await help.stopHelp("sam", at(HOUR))).toBeNull();
  });
});

describe("the card on Home", () => {
  beforeEach(() => void (process.env.DIVVY_FRIENDS_HELP = "1"));
  afterEach(() => void delete process.env.DIVVY_FRIENDS_HELP);

  it("is there from the first code until it's over, for that account only", async () => {
    expect(await help.helpUnderWay("sam", NOW)).toBeNull();
    const first = await help.typeHelpCode(await codeFrom("priya"), undefined, NOW);
    expect(await help.helpUnderWay("sam", NOW)).toEqual({
      id: first.requestId,
      helpers: ["Priya"],
      readyAt: null,
      expiresAt: at(2 * DAY).toISOString(),
    });
    await help.typeHelpCode(await codeFrom("ravi"), first.secret, NOW);
    expect(await help.helpUnderWay("sam", NOW)).toMatchObject({ helpers: ["Priya", "Ravi"], readyAt: at(HOUR).toISOString() });
    expect(await help.helpUnderWay("priya", NOW)).toBeNull();
    expect(await help.helpUnderWay("sam", at(HOUR + DAY))).toBeNull();
    await help.claimHelp(first.secret!, at(HOUR));
    expect(await help.helpUnderWay("sam", at(HOUR))).toBeNull();
  });

  it("goes when it's stopped, and isn't there while friends' help is off", async () => {
    await bothCodes();
    delete process.env.DIVVY_FRIENDS_HELP;
    expect(await help.helpUnderWay("sam", NOW)).toBeNull();
    process.env.DIVVY_FRIENDS_HELP = "1";
    await help.stopHelp("sam", NOW);
    expect(await help.helpUnderWay("sam", NOW)).toBeNull();
  });
});

describe("no chains", () => {
  it("someone friends let in can't help anyone else for 30 days", async () => {
    const { secret } = await bothCodes();
    await help.claimHelp(secret, at(HOUR));
    await expect(help.makeHelpCode("sam", "priya", at(2 * HOUR))).rejects.toThrow(/Friends let you back in/);
    expect((await help.makeHelpCode("sam", "priya", at(30 * DAY + HOUR))).code).toBeTruthy();
  });

  it("they still count towards needing two", async () => {
    const { secret } = await bothCodes();
    await help.claimHelp(secret, at(HOUR));
    // Sam can't help Priya yet, which must not make Ravi enough on his own.
    const { known, able: canToday } = await help.helpersFor(prisma, "priya", at(2 * HOUR));
    expect([known.sort(), canToday]).toEqual([["ravi", "sam"], ["ravi"]]);
    await expect(help.makeHelpCode("ravi", "priya", at(2 * HOUR))).rejects.toThrow(/takes two people/);
  });
});

describe("combining and deleting accounts", () => {
  it("combining moves the record, and ends anything the other account was part of", async () => {
    await person("samuel");
    const { secret } = await bothCodes();
    await help.claimHelp(secret, at(HOUR));
    await combine.combineAccounts("samuel", "sam");
    expect(await prisma.helpRequest.findFirst()).toMatchObject({ personId: "samuel", firstHelperId: "priya", secondHelperId: "ravi", doneAt: at(HOUR) });
    expect(await prisma.helpCode.count()).toBe(0);
  });

  it("two helpers who turn out to be one person don't count as two", async () => {
    // combineAccounts goes by the real clock, so this one starts now.
    const real = new Date();
    const first = await help.typeHelpCode(await codeFrom("priya", real), undefined, real);
    await help.typeHelpCode(await codeFrom("ravi", real), first.secret, real);
    await combine.combineAccounts("priya", "ravi");
    expect((await help.helpState(first.secret!, new Date())).status).toBe("over");
    expect(await prisma.helpRequest.findFirst()).toMatchObject({ firstHelperId: "priya", secondHelperId: "priya" });
  });

  it("combining keeps the longer stay in a group, and needing two", async () => {
    await person("samuel", { twoHelpersUntil: new Date(Date.now() + 5 * DAY) });
    await join("flat", "samuel", 2);
    await combine.combineAccounts("sam", "samuel");
    expect(await sinceOf("flat", "sam")).toEqual(at(-100 * DAY));
    expect((await prisma.person.findUniqueOrThrow({ where: { id: "sam" } })).twoHelpersUntil!.getTime()).toBeGreaterThan(Date.now());
  });

  it("deleting an account deletes its requests and codes, but not the record of helping", async () => {
    await bothCodes();
    await codeFrom("priya", NOW, "ravi");
    await codeFrom("ravi", NOW, "priya");
    await prisma.$transaction((tx) => help.deleteHelp(tx, "priya"));
    expect(await prisma.helpCode.count()).toBe(1);
    expect(await prisma.helpRequest.count()).toBe(1);
    await prisma.$transaction((tx) => help.deleteHelp(tx, "sam"));
    expect(await prisma.helpCode.count()).toBe(0);
    expect(await prisma.helpRequest.count()).toBe(0);
  });
});

describe("tidying up", () => {
  it("deletes old codes and requests that ran out, and keeps the record of the rest", async () => {
    const { secret } = await bothCodes();
    expect(await help.clearOldHelp(at(DAY))).toEqual({ codes: 0, requests: 0 });
    expect(await help.clearOldHelp(at(DAY + HOUR))).toEqual({ codes: 2, requests: 0 });
    await help.claimHelp(secret, at(2 * HOUR));
    await help.typeHelpCode(await codeFrom("priya", at(3 * HOUR)), undefined, at(3 * HOUR));
    await help.stopHelp("sam", at(4 * HOUR));
    await help.typeHelpCode(await codeFrom("ravi", at(8 * DAY)), undefined, at(8 * DAY));
    expect((await help.clearOldHelp(at(39 * DAY))).requests).toBe(0);
    expect((await help.clearOldHelp(at(41 * DAY))).requests).toBe(1);
    expect(await prisma.helpRequest.count({ where: { OR: [{ doneAt: { not: null } }, { stoppedAt: { not: null } }] } })).toBe(2);
  });
});

describe("the switch", () => {
  it("is off unless the server says so", () => {
    delete process.env.DIVVY_FRIENDS_HELP;
    expect(() => help.requireFriendsHelp()).toThrow("Not found.");
    process.env.DIVVY_FRIENDS_HELP = "1";
    expect(() => help.requireFriendsHelp()).not.toThrow();
    delete process.env.DIVVY_FRIENDS_HELP;
  });
});
