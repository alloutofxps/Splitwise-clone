/**
 * The real situations people get into with signing in, walked through the real
 * screens (findings items 59 and 60).
 *
 * New phone, app removed and added back, a lost key, a phone unused for 400 days,
 * and a browser inside another app. What can only be told on a real phone is
 * listed on the findings page, not pretended here.
 *
 *   node scripts/situations.mjs http://localhost:3000
 *
 * One section changes the test database directly, to make a sign-in look 400 days
 * old, so it only runs against this machine (DATABASE_URL, as for db-check.mjs).
 */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { chromium } from "playwright";

const BASE = process.argv[2] ?? "http://localhost:3000";
let passed = 0;
let failed = 0;
function check(name, ok, detail = "") {
  if (ok) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const errors = [];
const phone = { viewport: { width: 390, height: 844 } };

const fresh = async (options = {}, setup) => {
  const ctx = await browser.newContext({ ...phone, ...options });
  if (setup) await ctx.addInitScript(setup);
  const page = await ctx.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  return { ctx, page };
};
const homeScreen = () => Object.defineProperty(navigator, "standalone", { get: () => true });
const post = (page, url, body) =>
  page.evaluate(
    async ([u, b]) => {
      const r = await fetch(u, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
      return r.json();
    },
    [url, body],
  );
const whoAmI = (page) => page.evaluate(async () => (await (await fetch("/api/identity")).json()).me?.id ?? null);
const text = async (page) => (await page.locator("body").innerText()).replace(/\s+/g, " ");
const button = (page, name) => page.getByRole("button", { name });

/** An account with a group and a bill, signed in on a phone of its own. */
async function account(name) {
  const { ctx, page } = await fresh();
  await page.goto(BASE, { waitUntil: "networkidle" });
  const made = await post(page, "/api/identity", { displayName: name, defaultCurrency: "EUR" });
  const group = (await post(page, "/api/groups", { name: `${name}'s flat`, currency: "EUR" })).group;
  await post(page, "/api/expenses", {
    groupId: group.id,
    description: "Rent",
    amount: "1000",
    currency: "EUR",
    splitMode: "EXACT",
    payers: [{ personId: made.me.id, amount: "1000" }],
    splits: [{ personId: made.me.id, amount: "1000", included: true }],
  });
  return { ctx, page, id: made.me.id, key: made.recoveryKey, name, groupId: group.id };
}

const signInWithKey = async (page, key) => {
  await button(page, "Sign in with a recovery key").click({ timeout: 8000 });
  await page.getByPlaceholder("dvy_…").fill(key);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByPlaceholder("dvy_…").waitFor({ state: "detached", timeout: 10000 }).catch(() => {});
};

const groupsOf = (page) => page.evaluate(async () => (await (await fetch("/api/dashboard")).json()).groups.length);

/** The file "Save as file" and the share menu save (lib/client/recovery.ts). */
const keyFile = (key, name = "divvy-recovery-key.txt") => ({
  name,
  mimeType: "text/plain",
  buffer: Buffer.from(
    `Divvy recovery key\n\n${key}\n\nAnyone with this key can open your Divvy account. Keep it private.\nTo use it: open Divvy, tap "I already use Divvy", then "Sign in with a recovery key".\n`,
  ),
});

/** Taps "Choose the file you saved" (or its label) as a person would, and picks `file`. */
const chooseFile = async (page, scope, file, name = "Choose the file you saved") => {
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser", { timeout: 5000 }),
    scope.getByRole("button", { name }).click(),
  ]);
  await chooser.setFiles(file);
};

/** Waits for something that happens after the file is read, or gives up quietly. */
const until = async (test, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end && !(await test())) await new Promise((r) => setTimeout(r, 100));
};

// ---------------------------------------------------------------------------
console.log("\nA new phone, with the recovery key");
{
  const owner = await account("Nia");
  const { ctx, page } = await fresh();
  await page.goto(BASE, { waitUntil: "networkidle" });
  check("a phone that's never seen Divvy offers Get started", await button(page, /Get started/).isVisible());
  await button(page, "I already use Divvy").click();
  await signInWithKey(page, owner.key);
  check("the key brings the account back", (await whoAmI(page)) === owner.id);
  check("with its group", (await groupsOf(page)) === 1);
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(1000);
  check("and shows it", (await text(page)).includes("Nia's flat"), (await text(page)).slice(0, 160));
  check("without asking to back up again", !(await text(page)).includes("Back up your account"));
  await ctx.close();
  await owner.ctx.close();
}

// ---------------------------------------------------------------------------
// RULES G4: the key saved as a file is picked, not copied out of it.
console.log("\nA new phone, with the key saved as a file");
{
  const owner = await account("Fay");
  const { ctx, page } = await fresh();
  await page.goto(BASE, { waitUntil: "networkidle" });
  await button(page, "I already use Divvy").click();
  await button(page, "Sign in with a recovery key").click({ timeout: 8000 });
  const box = page.getByLabel("Your recovery key");
  await box.waitFor({ timeout: 8000 }).catch(() => {});
  check("the key box has a name a screen reader can say", await box.isVisible());

  await chooseFile(page, page, { name: "shopping.txt", mimeType: "text/plain", buffer: Buffer.from("milk, eggs, bread") });
  const wrongFile = page.getByText(/no Divvy recovery key in that file/);
  await wrongFile.waitFor({ timeout: 5000 }).catch(() => {});
  check("a file with no key in it says so", await wrongFile.isVisible());

  await chooseFile(page, page, keyFile(owner.key));
  await until(async () => (await box.inputValue()) === owner.key);
  check("choosing the saved file puts just the key in the box", (await box.inputValue()) === owner.key);
  check("and the message about the wrong file goes", (await wrongFile.count()) === 0);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByPlaceholder("dvy_…").waitFor({ state: "detached", timeout: 10000 }).catch(() => {});
  check("the file brings the account back", (await whoAmI(page)) === owner.id);
  check("with its group", (await groupsOf(page)) === 1);
  await ctx.close();

  // Copied out of Notes, words and all, and sent with Enter.
  const notes = await fresh();
  await notes.page.goto(BASE, { waitUntil: "networkidle" });
  await button(notes.page, "I already use Divvy").click();
  await button(notes.page, "Sign in with a recovery key").click({ timeout: 8000 });
  await notes.page.getByPlaceholder("dvy_…").fill(keyFile(owner.key).buffer.toString());
  await notes.page.getByPlaceholder("dvy_…").press("Enter");
  await notes.page.getByPlaceholder("dvy_…").waitFor({ state: "detached", timeout: 10000 }).catch(() => {});
  check("the whole note pasted, words and all, signs in with Enter", (await whoAmI(notes.page)) === owner.id);
  await notes.ctx.close();
  await owner.ctx.close();
}

// ---------------------------------------------------------------------------
// RULES G5: on a new phone, Face ID that came across with iCloud or Google is
// offered above the keyboard, in the name box, before a second account can be
// made. The browser's pretend Face ID stands in for the phone's: it picks the
// passkey the moment it's offered, as someone tapping it would.
console.log("\nA new phone, with Face ID that came across with iCloud or Google");
{
  // The whole browser, as for the screen pictures: the offer is part of its
  // autofill.
  const full = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: "chromium" });
  /**
   * A phone. With `faceId`, it has the pretend Face ID, holding `passkey` if
   * given. Without, it's a phone with no Divvy passkey: the browser keeps the
   * offer open and shows nothing, as a real one does. With `slowConnection`,
   * the challenge for the offer takes 2 seconds to arrive, and making an
   * account 4. Notes each
   * time the page asks for a passkey, and whether that was taken back, and
   * each account the phone makes.
   */
  const aPhone = async ({ faceId = false, passkey, slowConnection = false } = {}) => {
    // Slowing it needs the offline helper out of the way: it answers before
    // the test can hold the answer back.
    const ctx = await full.newContext(slowConnection ? { ...phone, serviceWorkers: "block" } : phone);
    await ctx.addInitScript(() => {
      const ask = navigator.credentials.get.bind(navigator.credentials);
      window.__asked = [];
      navigator.credentials.get = (options) => {
        const request = { aboveKeyboard: options?.mediation === "conditional", stopped: false };
        options?.signal?.addEventListener("abort", () => (request.stopped = true));
        window.__asked.push(request);
        return ask(options);
      };
    });
    const page = await ctx.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    const made = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && new URL(request.url()).pathname === "/api/identity") made.push(request.url());
    });
    const held = { ctx, page, made };
    if (slowConnection) {
      const slow = (ms) => async (route) => {
        if (route.request().method() === "POST" || route.request().url().includes("/passkeys/")) await new Promise((resolve) => setTimeout(resolve, ms));
        return route.continue();
      };
      await page.route("**/api/identity/passkeys/auth", slow(2000));
      await page.route("**/api/identity", slow(4000));
    }
    if (faceId) {
      held.cdp = await ctx.newCDPSession(page);
      await held.cdp.send("WebAuthn.enable");
      held.authenticatorId = (
        await held.cdp.send("WebAuthn.addVirtualAuthenticator", {
          options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
        })
      ).authenticatorId;
      if (passkey) await held.cdp.send("WebAuthn.addCredential", { authenticatorId: held.authenticatorId, credential: passkey });
    }
    return held;
  };
  /**
   * The passkey as it is on this phone, to carry to the next, as iCloud or
   * Google would. With its count of uses: the server refuses a passkey whose
   * count goes back, as a copied one's would.
   */
  const passkeyOn = async (held) => (await held.cdp.send("WebAuthn.getCredentials", { authenticatorId: held.authenticatorId })).credentials[0];
  const asked = (page) => page.evaluate(() => window.__asked ?? []);
  const nameBox = (page) => page.getByLabel("Your name");

  // The old phone: someone new sets Divvy up, with Face ID. Nothing on it yet
  // for the name box to offer.
  const old = await aPhone({ faceId: true });
  await old.page.goto(BASE, { waitUntil: "networkidle" });
  check(
    "this browser can offer a passkey above the keyboard",
    await old.page.evaluate(async () => (await PublicKeyCredential.isConditionalMediationAvailable?.()) === true),
  );
  await button(old.page, "Get started").click();
  await nameBox(old.page).waitFor({ timeout: 8000 });
  await until(async () => (await asked(old.page)).length > 0);
  const firstAsk = await asked(old.page);
  check("the name box asks the phone for a Divvy passkey to offer", firstAsk.length === 1 && firstAsk[0].aboveKeyboard, JSON.stringify(firstAsk));
  check("and is marked for one", (await nameBox(old.page).getAttribute("autocomplete")) === "username webauthn");
  await old.page.waitForTimeout(1000);
  check("with none on the phone, nothing happens: still the name, signed out", (await nameBox(old.page).isVisible()) && (await whoAmI(old.page)) === null);
  await nameBox(old.page).fill("Oona Old");
  await button(old.page, "Continue").click();
  await button(old.page, "Use Face ID or fingerprint").click({ timeout: 15000 });
  await until(async () => Boolean(await passkeyOn(old)), 10000);
  await old.page.waitForLoadState("networkidle");
  const oona = await whoAmI(old.page);
  check("Continue makes the account, and Face ID is set up for it", oona !== null && old.made.length === 1 && Boolean(await passkeyOn(old)));
  await post(old.page, "/api/groups", { name: "Oona's flat", currency: "EUR" });
  let passkey = await passkeyOn(old);
  await old.ctx.close();

  // The new phone: the same passkey, come across with iCloud or Google. Oona
  // taps Get started, as she did on the old one.
  const next = await aPhone({ faceId: true, passkey });
  await next.page.goto(BASE, { waitUntil: "networkidle" });
  const welcomed = next.page.getByText("Welcome back").first().waitFor({ timeout: 10000 }).then(() => true, () => false);
  await button(next.page, "Get started").click();
  await next.page.getByText("Oona's flat").first().waitFor({ timeout: 10000 }).catch(() => {});
  check("picking it above the keyboard signs in as the same person", (await whoAmI(next.page)) === oona);
  check("the first time, making no second account", (await asked(next.page)).length === 1 && next.made.length === 0);
  check("and says Welcome back", await welcomed);
  check("Home shows their group", (await groupsOf(next.page)) === 1 && (await text(next.page)).includes("Oona's flat"), (await text(next.page)).slice(0, 160));
  passkey = await passkeyOn(next);
  await next.ctx.close();

  // An invite opened on the new phone, where Oona taps "I'm new to Divvy".
  const host = await account("Hal");
  const code = await host.page.evaluate(async (id) => (await (await fetch(`/api/groups/${id}`)).json()).group.inviteCode, host.groupId);
  const invited = await aPhone({ faceId: true, passkey });
  await invited.page.goto(`${BASE}/join/${code}`, { waitUntil: "networkidle" });
  await button(invited.page, /new to Divvy/).click();
  await invited.page.getByText("Joining as").waitFor({ timeout: 10000 }).catch(() => {});
  check("the invite's name box offers it too, and picking it signs in", /Joining as\s+Oona Old/.test(await text(invited.page)), (await text(invited.page)).slice(0, 160));
  check("the first time", (await asked(invited.page)).length === 1);
  await button(invited.page, /^Join /).click();
  await invited.page.waitForURL(/\/groups\//, { timeout: 10000 }).catch(() => {});
  check("Join then joins as the same person", /\/groups\//.test(invited.page.url()) && (await whoAmI(invited.page)) === oona, invited.page.url());
  check("who now has both groups, and still one account", (await groupsOf(invited.page)) === 2 && invited.made.length === 0);
  passkey = await passkeyOn(invited);
  await invited.ctx.close();

  // Someone new, with no Divvy passkey on their phone: the offer waits,
  // unseen, until they go back or carry on.
  const newcomer = await aPhone();
  await newcomer.page.goto(BASE, { waitUntil: "networkidle" });
  await button(newcomer.page, "Get started").click();
  await nameBox(newcomer.page).waitFor({ timeout: 8000 });
  await until(async () => (await asked(newcomer.page)).length > 0);
  await newcomer.page.waitForTimeout(1000);
  check("with no passkey, the offer waits unseen", (await asked(newcomer.page)).length === 1 && !(await asked(newcomer.page))[0].stopped);
  await button(newcomer.page, "Back").click();
  await until(async () => (await asked(newcomer.page))[0]?.stopped === true);
  check("Back takes it away", (await asked(newcomer.page))[0]?.stopped === true);
  await button(newcomer.page, "Get started").click();
  await nameBox(newcomer.page).waitFor({ timeout: 8000 });
  await until(async () => (await asked(newcomer.page)).length > 1);
  check("coming back offers it again", (await asked(newcomer.page)).length === 2 && !(await asked(newcomer.page))[1].stopped);
  await nameBox(newcomer.page).fill("Nell New");
  await button(newcomer.page, "Continue").click();
  await until(async () => (await whoAmI(newcomer.page)) !== null, 10000);
  const nell = await whoAmI(newcomer.page);
  check("Continue takes it away and makes the new account", (await asked(newcomer.page))[1]?.stopped === true && nell !== null && nell !== oona && newcomer.made.length === 1);
  await newcomer.ctx.close();

  // Someone quick, on a slow connection: Continue tapped while the offer's
  // challenge is still on its way, and it arrives while the account is still
  // being made, under a name box still on screen. It mustn't start then, or a
  // pick could sign in to another account over the one being made.
  const quick = await aPhone({ slowConnection: true });
  await quick.page.goto(BASE, { waitUntil: "networkidle" });
  const challenge = quick.page.waitForRequest((request) => request.url().includes("/api/identity/passkeys/auth"), { timeout: 8000 });
  await button(quick.page, "Get started").click();
  await challenge;
  await nameBox(quick.page).fill("Quinn Quick");
  await button(quick.page, "Continue").click();
  await until(async () => (await whoAmI(quick.page)) !== null, 15000);
  await quick.page.waitForTimeout(1000);
  check("Continue before the offer is ready: it never starts", (await asked(quick.page)).length === 0 && quick.made.length === 1, JSON.stringify(await asked(quick.page)));
  await quick.ctx.close();

  const joiner = await aPhone();
  await joiner.page.goto(`${BASE}/join/${code}`, { waitUntil: "networkidle" });
  await button(joiner.page, /new to Divvy/).click();
  const priya = joiner.page.getByPlaceholder("Priya");
  await priya.waitFor({ timeout: 8000 });
  await until(async () => (await asked(joiner.page)).length > 0);
  check(
    "the invite's name box is marked for a passkey, and offers one",
    (await priya.getAttribute("autocomplete")) === "username webauthn" && (await asked(joiner.page))[0]?.aboveKeyboard === true,
  );
  await priya.fill("Jo Joiner");
  await button(joiner.page, /^Join /).click();
  await until(async () => (await whoAmI(joiner.page)) !== null, 10000);
  const jo = await whoAmI(joiner.page);
  check("Join takes it away and makes the new account", (await asked(joiner.page))[0]?.stopped === true && jo !== null && jo !== oona && joiner.made.length === 1);
  await joiner.ctx.close();

  // A pick that fails, as when the name step was left open longer than the 5
  // minutes the server gives a passkey to answer in. The server's answer is
  // made up here, in its own words; the second pick reaches it as usual.
  const late = await aPhone({ faceId: true, passkey });
  let failOnce = true;
  await late.page.route("**/api/identity/passkeys/auth", (route) => {
    if (route.request().method() !== "POST" || !failOnce) return route.continue();
    failOnce = false;
    return route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ error: "That took too long. Please try again." }) });
  });
  await late.page.goto(BASE, { waitUntil: "networkidle" });
  const toldWhy = late.page.getByText("That took too long. Please try again.").first().waitFor({ timeout: 10000 }).then(() => true, () => false);
  await button(late.page, "Get started").click();
  check("a pick that fails says why", await toldWhy);
  await late.page.getByText("Oona's flat").first().waitFor({ timeout: 10000 }).catch(() => {});
  const lateAsks = await asked(late.page);
  check("and it's offered again, with a fresh request", lateAsks.length === 2 && lateAsks.every((a) => a.aboveKeyboard), JSON.stringify(lateAsks));
  check("which then signs in, still with no second account", (await whoAmI(late.page)) === oona && late.made.length === 0);
  await late.ctx.close();

  // -------------------------------------------------------------------------
  // RULES G6: signed in on a new phone with the key or a code, Divvy offers
  // Face ID there, once.
  console.log("\nA new phone, signed in with the key or a code, then offered Face ID");
  const kai = await account("Kai");
  const devicesOf = (page) => page.evaluate(async () => (await (await fetch("/api/identity/devices")).json()).passkeys ?? []);
  const offered = async (page, what) => {
    const title = page.getByRole("heading", { name: `Skip the ${what} next time` });
    await title.waitFor({ timeout: 10000 }).catch(() => {});
    return title.isVisible();
  };

  // With the key, on a phone with Face ID and nothing on it for Divvy.
  const withKey = await aPhone({ faceId: true });
  await withKey.page.goto(BASE, { waitUntil: "networkidle" });
  await button(withKey.page, "I already use Divvy").click();
  await signInWithKey(withKey.page, kai.key);
  check("signing in with the key offers Face ID next", await offered(withKey.page, "key"));
  check("already signed in behind it", (await whoAmI(withKey.page)) === kai.id);
  check(
    "the offer takes keyboard focus, for a screen reader",
    await withKey.page.evaluate(() => document.activeElement?.textContent === "Skip the key next time"),
  );
  await button(withKey.page, "Use Face ID or fingerprint").click();
  await until(async () => Boolean(await passkeyOn(withKey)), 10000);
  await withKey.page.getByText("Kai's flat").first().waitFor({ timeout: 10000 }).catch(() => {});
  check("Use Face ID sets it up and goes on to Home", Boolean(await passkeyOn(withKey)) && (await text(withKey.page)).includes("Kai's flat"), (await text(withKey.page)).slice(0, 160));
  check("Divvy has the passkey for this account", (await devicesOf(withKey.page)).length === 1);
  await withKey.page.reload({ waitUntil: "networkidle" });
  await withKey.page.waitForTimeout(800);
  check("and doesn't ask again", !(await text(withKey.page)).includes("Skip the"));
  let kaiPasskey = await passkeyOn(withKey);
  await withKey.ctx.close();

  // Next time, on another phone with it, Face ID is the way in, with no offer.
  const nextTime = await aPhone({ faceId: true, passkey: kaiPasskey });
  await nextTime.page.goto(BASE, { waitUntil: "networkidle" });
  await button(nextTime.page, "Get started").click();
  await nextTime.page.getByText("Kai's flat").first().waitFor({ timeout: 10000 }).catch(() => {});
  check("next time, Face ID signs in", (await whoAmI(nextTime.page)) === kai.id && nextTime.made.length === 0);
  check("and signing in with Face ID never offers it", !(await text(nextTime.page)).includes("Skip the"));
  kaiPasskey = await passkeyOn(nextTime);
  await nextTime.ctx.close();

  // Not now.
  const notNow = await aPhone({ faceId: true });
  await notNow.page.goto(BASE, { waitUntil: "networkidle" });
  await button(notNow.page, "I already use Divvy").click();
  await signInWithKey(notNow.page, kai.key);
  await offered(notNow.page, "key");
  await button(notNow.page, "Not now").click();
  await notNow.page.getByText("Kai's flat").first().waitFor({ timeout: 10000 }).catch(() => {});
  check("Not now goes on to Home", (await text(notNow.page)).includes("Kai's flat"));
  check("without making a passkey", !(await passkeyOn(notNow)) && (await devicesOf(notNow.page)).length === 1);
  await notNow.page.reload({ waitUntil: "networkidle" });
  await notNow.page.waitForTimeout(800);
  check("and it isn't asked again", !(await text(notNow.page)).includes("Skip the") && (await text(notNow.page)).includes("Kai's flat"));
  await notNow.ctx.close();

  // With a sign-in code from a phone that's signed in.
  const link = await post(kai.page, "/api/identity/link", {});
  const withCode = await aPhone({ faceId: true });
  await withCode.page.goto(BASE, { waitUntil: "networkidle" });
  await button(withCode.page, "I already use Divvy").click();
  await button(withCode.page, "Sign in with a code").click({ timeout: 8000 });
  await withCode.page.getByLabel("Your sign-in code").fill(link.code);
  await withCode.page.getByRole("button", { name: "Sign in", exact: true }).click();
  check("signing in with a code offers it too, in its own words", await offered(withCode.page, "code"));
  await button(withCode.page, "Not now").click();
  await withCode.page.getByText("Kai's flat").first().waitFor({ timeout: 10000 }).catch(() => {});
  check("as the same person", (await whoAmI(withCode.page)) === kai.id);
  await withCode.ctx.close();

  // A phone without Face ID or a fingerprint goes straight on.
  const noFaceId = await aPhone();
  await noFaceId.ctx.addInitScript(() => {
    PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = async () => false;
  });
  await noFaceId.page.goto(BASE, { waitUntil: "networkidle" });
  await button(noFaceId.page, "I already use Divvy").click();
  await signInWithKey(noFaceId.page, kai.key);
  await noFaceId.page.getByText("Kai's flat").first().waitFor({ timeout: 10000 }).catch(() => {});
  check("with no Face ID or fingerprint, the key goes straight to Home", (await text(noFaceId.page)).includes("Kai's flat") && !(await text(noFaceId.page)).includes("Skip the"));
  await noFaceId.ctx.close();

  // A phone that already holds Kai's passkey, signed in with the key anyway.
  const hasIt = await aPhone({ faceId: true, passkey: kaiPasskey });
  await hasIt.page.goto(BASE, { waitUntil: "networkidle" });
  await button(hasIt.page, "I already use Divvy").click();
  await signInWithKey(hasIt.page, kai.key);
  await offered(hasIt.page, "key");
  const already = hasIt.page.getByText("Face ID or fingerprint is already set up here").first().waitFor({ timeout: 10000 }).then(() => true, () => false);
  await button(hasIt.page, "Use Face ID or fingerprint").click();
  check("where it's already set up, it says so", await already);
  await hasIt.page.getByText("Kai's flat").first().waitFor({ timeout: 10000 }).catch(() => {});
  check("and goes on, with no second passkey", (await text(hasIt.page)).includes("Kai's flat") && (await devicesOf(hasIt.page)).length === 1);
  await hasIt.ctx.close();

  // An invite, opened on a new phone by someone who already uses Divvy.
  const joining = await aPhone({ faceId: true });
  await joining.page.goto(`${BASE}/join/${code}`, { waitUntil: "networkidle" });
  await button(joining.page, "I already use Divvy").click();
  await button(joining.page, "Sign in with a recovery key").click({ timeout: 8000 });
  await joining.page.getByPlaceholder("dvy_…").fill(kai.key);
  await joining.page.getByRole("button", { name: "Sign in", exact: true }).click();
  check("on an invite, the key offers Face ID before joining", await offered(joining.page, "key"));
  check("with the group still shown above it", (await text(joining.page)).includes("Hal's flat"), (await text(joining.page)).slice(0, 160));
  await button(joining.page, "Not now").click();
  await button(joining.page, /^Join /).click({ timeout: 10000 });
  await joining.page.waitForURL(/\/groups\//, { timeout: 10000 }).catch(() => {});
  check("then Join joins as the same person", /\/groups\//.test(joining.page.url()) && (await whoAmI(joining.page)) === kai.id, joining.page.url());
  await joining.ctx.close();
  await kai.ctx.close();

  await host.ctx.close();
  await full.close();
}

// ---------------------------------------------------------------------------
console.log("\nDeleting an account, confirmed with the key file");
{
  const { ctx, page } = await fresh();
  await page.goto(BASE, { waitUntil: "networkidle" });
  const made = await post(page, "/api/identity", { displayName: "Dee Parting", defaultCurrency: "EUR" });
  await page.goto(`${BASE}/account`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Delete account", exact: true }).click({ timeout: 8000 });
  const dialog = page.getByRole("dialog", { name: "Delete your account?" });
  await dialog.getByRole("button", { name: "Choose the file you saved" }).waitFor({ timeout: 8000 }).catch(() => {});
  await chooseFile(page, dialog, keyFile(made.recoveryKey));
  const box = dialog.getByLabel(/Paste your recovery key/);
  await until(async () => (await box.inputValue()) === made.recoveryKey);
  check("with no passkey here, the saved file fills in the key", (await box.inputValue()) === made.recoveryKey);
  await dialog.getByRole("button", { name: "Delete account", exact: true }).click();
  await until(async () => (await whoAmI(page).catch(() => "?")) === null, 10000);
  const gone = await whoAmI(page).catch((error) => `couldn't ask: ${error.message}`);
  check("and the account is deleted", gone === null, String(gone));
  const again = await post(page, "/api/identity/restore", { recoveryKey: made.recoveryKey });
  check("its key no longer opens anything", !again.me, JSON.stringify(again).slice(0, 120));
  await ctx.close();
}

// ---------------------------------------------------------------------------
console.log("\nA new phone, with the old one to hand");
{
  const owner = await account("Oli");
  const link = await post(owner.page, "/api/identity/link", {});
  const { ctx, page } = await fresh();
  await page.goto(`${BASE}${link.path}`, { waitUntil: "networkidle" });
  await page.getByText("You’re signed in").waitFor({ timeout: 8000 }).catch(() => {});
  check("the QR code's link signs the new phone in", (await whoAmI(page)) === owner.id);
  await ctx.close();
  await owner.ctx.close();
}

// ---------------------------------------------------------------------------
// Copying the key out of Notes means leaving Divvy and coming back, which
// asks the server again. Setup must still be where it was.
console.log("\nAway to Notes and back, halfway through");
{
  /** Leaves the app and comes back, as switching to Notes does. */
  const awayAndBack = async (page) => {
    const asked = page.waitForResponse((response) => response.url().includes("/api/dashboard"), { timeout: 5000 }).catch(() => null);
    await page.evaluate(() => {
      for (const state of ["hidden", "visible"]) {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
        document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
      }
    });
    const answer = await asked;
    await page.waitForTimeout(600);
    return answer !== null;
  };
  /** What's in the box after coming back, or null if the screen has gone. */
  const kept = async (box) => ((await box.count()) === 1 ? box.inputValue() : null);

  const { ctx, page } = await fresh();
  await page.goto(BASE, { waitUntil: "networkidle" });
  await button(page, "I already use Divvy").click();
  await button(page, "Sign in with a recovery key").click({ timeout: 8000 });
  await page.getByPlaceholder("dvy_…").fill("dvy_half");
  check("coming back asks the server again", await awayAndBack(page));
  check("and the key screen is still there, with what was typed", (await kept(page.getByPlaceholder("dvy_…"))) === "dvy_half");

  await page.goto(BASE, { waitUntil: "networkidle" });
  await button(page, "I already use Divvy").click();
  await button(page, "Sign in with a code").click({ timeout: 8000 });
  await page.getByLabel("Your sign-in code").fill("k7fq");
  await awayAndBack(page);
  check("so is the code screen, with its code", (await kept(page.getByLabel("Your sign-in code"))) === "k7fq");

  await page.goto(BASE, { waitUntil: "networkidle" });
  await button(page, "Get started").click();
  await page.getByLabel("Your name").fill("Hana Half");
  await awayAndBack(page);
  check("and the name screen, with the name", (await kept(page.getByLabel("Your name"))) === "Hana Half");
  await ctx.close();
}

// ---------------------------------------------------------------------------
console.log("\nThe app removed and added back");
{
  const owner = await account("Pia");
  // Nothing of the old app survives: a new context with no cookies or storage.
  const { ctx, page } = await fresh({}, homeScreen);
  await page.goto(BASE, { waitUntil: "networkidle" });
  const shown = await text(page);
  check("the home-screen app leads with signing back in", /Already use Divvy\? Sign back in/.test(shown), shown.slice(0, 200));
  check("the way to sign in is on the first screen", await button(page, "Sign in with a recovery key").evaluate((el) => {
    const box = el.getBoundingClientRect();
    return box.bottom <= innerHeight;
  }));
  await signInWithKey(page, owner.key);
  check("the key brings it back", (await whoAmI(page)) === owner.id);
  await ctx.close();
  await owner.ctx.close();
}

// ---------------------------------------------------------------------------
console.log("\nA phone that forgot its sign-in, and nothing else");
{
  const owner = await account("Quin");
  // Nobody has shown this account's key works, so Home asks it to back up.
  await owner.page.goto(BASE, { waitUntil: "networkidle" });
  await owner.page.waitForTimeout(1000);
  check("Home asks this account to back up", (await text(owner.page)).includes("Back up your account"));
  await owner.ctx.clearCookies();
  await owner.page.goto(BASE, { waitUntil: "networkidle" });
  const shown = await text(owner.page);
  check("in a browser too, it leads with signing back in", /Already use Divvy\? Sign back in/.test(shown), shown.slice(0, 200));
  check("the drawing for new people has gone, so the buttons fit", await button(owner.page, "Sign in with a recovery key").evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight));
  check("someone else can still start", await button(owner.page, /new to Divvy/).isVisible());
  await signInWithKey(owner.page, owner.key);
  check("the key brings it back", (await whoAmI(owner.page)) === owner.id);
  await owner.page.goto(BASE, { waitUntil: "networkidle" });
  await owner.page.waitForTimeout(1000);
  check("and the reminder goes, since they've just used their key", !(await text(owner.page)).includes("Back up your account"));
  await owner.ctx.close();
}

// ---------------------------------------------------------------------------
// RULES G2: the reminder is kept on the server, so a browser clearing
// its storage can't lose it, and every phone says the same.
console.log("\nThe reminder to back up, on every phone");
{
  const owner = await account("Remy");
  const cookies = await owner.ctx.cookies();
  // A second phone signed in to the same account (the same sign-in will do:
  // what matters is that it has none of the first phone's storage).
  const { ctx, page } = await fresh();
  await ctx.addCookies(cookies);
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(1000);
  check("a phone with nothing stored still asks to back up", (await text(page)).includes("Back up your account"));
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(1000);
  check("and still does after its storage is wiped", (await text(page)).includes("Back up your account"));
  // The key is shown to work on the first phone...
  await post(owner.page, "/api/identity/recovery/check", { recoveryKey: owner.key });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(1000);
  // ...and the second one stops asking too.
  check("once the key is checked on one phone, the other stops asking", !(await text(page)).includes("Back up your account"));
  await ctx.close();
  await owner.ctx.close();
}

// ---------------------------------------------------------------------------
console.log("\nA lost recovery key, still signed in somewhere");
{
  const owner = await account("Rae");
  await owner.page.goto(`${BASE}/account`, { waitUntil: "networkidle" });
  await button(owner.page, /Recovery key/).first().click({ timeout: 8000 });
  await owner.page.waitForTimeout(500);
  const sheet = await text(owner.page);
  check("You, Recovery key explains that a new one replaces it", /new/i.test(sheet), sheet.slice(-300));
  const rotated = await post(owner.page, "/api/identity/recovery", {});
  const newKey = rotated.recoveryKey;
  check("a new key can be made", typeof newKey === "string" && newKey.startsWith("dvy_"), JSON.stringify(rotated).slice(0, 120));

  const { ctx, page } = await fresh();
  await page.goto(BASE, { waitUntil: "networkidle" });
  await button(page, "I already use Divvy").click();
  await button(page, "Sign in with a recovery key").click();
  await page.getByPlaceholder("dvy_…").waitFor({ timeout: 5000 }).catch(() => {});
  check("the screen says what to do if it's lost", (await text(page)).includes("Lost it?"));
  await page.getByPlaceholder("dvy_…").fill(owner.key);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForTimeout(800);
  check("the old key no longer works", (await whoAmI(page)) === null);
  await page.getByPlaceholder("dvy_…").fill(newKey);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByPlaceholder("dvy_…").waitFor({ state: "detached", timeout: 10000 }).catch(() => {});
  check("the new one does", (await whoAmI(page)) === owner.id);
  await ctx.close();
  await owner.ctx.close();
}

// ---------------------------------------------------------------------------
console.log("\nA lost recovery key, signed in nowhere");
{
  const owner = await account("Sol");
  await owner.ctx.close();
  const { ctx, page } = await fresh();
  await page.goto(BASE, { waitUntil: "networkidle" });
  await button(page, "I already use Divvy").click();
  await button(page, "Sign in with a recovery key").click();
  await page.getByPlaceholder("dvy_…").fill("dvy_a_guess_that_is_not_a_real_key_at_all");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByText("That key didn").first().waitFor({ timeout: 5000 }).catch(() => {});
  check("a wrong key says so", (await page.getByText("That key didn").count()) > 0);
  check("and offers \"I can't get in\" right there", await button(page, "I can’t get in").isVisible());
  await ctx.close();
}

// ---------------------------------------------------------------------------
console.log("\nA phone unused for 400 days");
if (/localhost|127\.0\.0\.1/.test(BASE) && process.env.DATABASE_URL) {
  const require = createRequire(path.join(process.cwd(), "package.json"));
  const Database = require("better-sqlite3");
  let file = process.env.DATABASE_URL.replace(/^file:/, "").split("?")[0];
  if (!file.startsWith("/") && !/^[A-Za-z]:/.test(file)) file = path.join("prisma", file);
  const db = new Database(file);
  const age = (id, days) => db.prepare('UPDATE "Session" SET "lastSeenAt" = ? WHERE "personId" = ?').run(Date.now() - days * 86_400_000, id);

  const owner = await account("Tao");
  await owner.page.goto(BASE, { waitUntil: "networkidle" });
  await owner.page.waitForTimeout(600);

  // It was 180 days until December 2026 (SIGN-IN-PLAN decision 2).
  age(owner.id, 200);
  check("200 days on, still signed in", (await whoAmI(owner.page)) === owner.id);
  age(owner.id, 399);
  check("399 days on, still signed in", (await whoAmI(owner.page)) === owner.id);
  const touched = db.prepare('SELECT MAX("lastSeenAt") AS at FROM "Session" WHERE "personId" = ?').get(owner.id).at;
  check("and the clock starts again", Date.now() - Number(touched) < 3_600_000, String(touched));

  age(owner.id, 401);
  await owner.page.goto(BASE, { waitUntil: "networkidle" });
  await owner.page.waitForTimeout(800);
  const shown = await text(owner.page);
  check("401 days on, signed out", (await whoAmI(owner.page)) === null);
  check("and offered signing back in, not a new account first", /Already use Divvy\? Sign back in/.test(shown), shown.slice(0, 200));
  await signInWithKey(owner.page, owner.key);
  check("the key still works", (await whoAmI(owner.page)) === owner.id);
  check("and everything's still there", (await groupsOf(owner.page)) === 1);
  db.close();
  await owner.ctx.close();
} else {
  console.log("    skipped: needs a local server and DATABASE_URL");
}

// ---------------------------------------------------------------------------
// SIGN-IN-PLAN section 6: someone who was here before an item went out sees
// it once, read on one phone means read on all of them, and someone new
// starts with an empty list.
console.log("\nWhat's new, read once on every phone");
if (/localhost|127\.0\.0\.1/.test(BASE) && process.env.DATABASE_URL) {
  const require = createRequire(path.join(process.cwd(), "package.json"));
  const Database = require("better-sqlite3");
  let file = process.env.DATABASE_URL.replace(/^file:/, "").split("?")[0];
  if (!file.startsWith("/") && !/^[A-Za-z]:/.test(file)) file = path.join("prisma", file);
  const db = new Database(file);

  const whatsNewRow = (page) => page.getByRole("button", { name: /^What.s new/ });
  const hasDot = async (page) => (await whatsNewRow(page).locator('[aria-label="Unread"]').count()) > 0;
  const openYou = async (page) => {
    await page.goto(BASE + "/account", { waitUntil: "networkidle" });
    await whatsNewRow(page).waitFor({ timeout: 10000 }).catch(() => {});
  };
  const sheet = (page) => page.getByRole("dialog", { name: /What.s new/ });

  // Here since October, before the first item went out.
  const wes = await account("Wes");
  db.prepare('UPDATE "Person" SET "createdAt" = ? WHERE "id" = ?').run(Date.parse("2026-10-01T09:00:00Z"), wes.id);
  await openYou(wes.page);
  check("someone here before it went out sees a dot on What's new", await hasDot(wes.page));
  await whatsNewRow(wes.page).click();
  await sheet(wes.page).waitFor({ timeout: 8000 }).catch(() => {});
  const listed = await sheet(wes.page).innerText().catch(() => "");
  check("the list has the first item, with its date", /Never lose your account/.test(listed) && /7 December 2026/.test(listed), listed.slice(0, 200));
  check("and Back up now, since this account isn't backed up yet", await sheet(wes.page).getByRole("button", { name: "Back up now" }).isVisible());
  check("opening it takes the dot away", !(await hasDot(wes.page)));
  await sheet(wes.page).getByRole("button", { name: "Back up now" }).click();
  await wes.page.getByRole("dialog", { name: "Recovery key" }).waitFor({ timeout: 8000 }).catch(() => {});
  check("Back up now opens the recovery key, as Back up your account does", await wes.page.getByRole("dialog", { name: "Recovery key" }).isVisible());
  await wes.page.keyboard.press("Escape");
  await openYou(wes.page);
  check("and the dot stays gone", !(await hasDot(wes.page)));

  // The same person on a second phone: already read.
  const second = await fresh();
  await second.page.goto(BASE, { waitUntil: "networkidle" });
  await button(second.page, "I already use Divvy").click();
  await signInWithKey(second.page, wes.key);
  await openYou(second.page);
  check("read on one phone, it's read on the next", (await whoAmI(second.page)) === wes.id && !(await hasDot(second.page)));
  await whatsNewRow(second.page).click();
  await sheet(second.page).waitFor({ timeout: 8000 }).catch(() => {});
  check("the item is still there to read", /Never lose your account/.test(await sheet(second.page).innerText().catch(() => "")));
  // Signing in with the key showed it works, so there's nothing to back up.
  check("without Back up now once the account is backed up", (await sheet(second.page).getByRole("button", { name: "Back up now" }).count()) === 0);
  await second.ctx.close();
  await wes.ctx.close();

  // Someone new: no backlog.
  const xia = await account("Xia");
  await openYou(xia.page);
  check("someone new sees no dot", !(await hasDot(xia.page)));
  await whatsNewRow(xia.page).click();
  await sheet(xia.page).waitFor({ timeout: 8000 }).catch(() => {});
  check("and an empty list, not a backlog", /Nothing new yet/.test(await sheet(xia.page).innerText().catch(() => "")));
  await xia.ctx.close();
  db.close();
} else {
  console.log("    skipped: needs a local server and DATABASE_URL");
}

// ---------------------------------------------------------------------------
// SIGN-IN-PLAN section 6: something important opens by itself, once, the next
// time Divvy opens on Home, and never on the visit where someone has just
// signed in. "Back up now" there, and "Back up your account" on Home, open
// what settles it rather than leaving them to find it.
console.log("\nImportant news, shown once when Divvy opens");
if (/localhost|127\.0\.0\.1/.test(BASE) && process.env.DATABASE_URL) {
  const require = createRequire(path.join(process.cwd(), "package.json"));
  const Database = require("better-sqlite3");
  let file = process.env.DATABASE_URL.replace(/^file:/, "").split("?")[0];
  if (!file.startsWith("/") && !/^[A-Za-z]:/.test(file)) file = path.join("prisma", file);
  const db = new Database(file);

  // Here since October, before the first item went out.
  const backdate = (id) => db.prepare('UPDATE "Person" SET "createdAt" = ? WHERE "id" = ?').run(Date.parse("2026-10-01T09:00:00Z"), id);
  const news = (page) => page.getByRole("dialog", { name: /What.s new/ });
  const recoveryKey = (page) => page.getByRole("dialog", { name: "Recovery key" });
  const openHome = (page) => page.goto(BASE, { waitUntil: "networkidle" });
  const appears = (page) => news(page).waitFor({ timeout: 8000 }).then(() => true, () => false);
  // Well past the moment it would have risen.
  const staysAway = async (page) => {
    await page.waitForTimeout(2500);
    return (await news(page).count()) === 0;
  };
  // No Face ID offer after signing in, so the visit goes straight to Home.
  const noFaceId = () => {
    if (window.PublicKeyCredential) window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = () => Promise.resolve(false);
  };

  const yan = await account("Yan");
  backdate(yan.id);
  await openHome(yan.page);
  check("someone here before it went out sees it by itself on Home", await appears(yan.page));
  const shown = await news(yan.page).innerText().catch(() => "");
  check(
    "with the item, Back up now, and where to find it again",
    /Never lose your account/.test(shown) && /Back up now/.test(shown) && /You can find this again under You, What’s new\./.test(shown),
    shown.slice(0, 300),
  );
  await yan.page.keyboard.press("Escape");
  await news(yan.page).waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  await openHome(yan.page);
  check("it shows once, not the next time Divvy opens", await staysAway(yan.page));
  await yan.page.goto(BASE + "/account", { waitUntil: "networkidle" });
  check(
    "and You shows it as read",
    (await yan.page.getByRole("button", { name: /^What.s new/ }).locator('[aria-label="Unread"]').count()) === 0,
  );
  const other = await fresh({}, noFaceId);
  await other.page.goto(BASE, { waitUntil: "networkidle" });
  await button(other.page, "I already use Divvy").click();
  await signInWithKey(other.page, yan.key);
  await openHome(other.page);
  check("seen on one phone, it doesn't open on the next", (await whoAmI(other.page)) === yan.id && (await staysAway(other.page)));
  await other.ctx.close();
  await yan.ctx.close();

  const zed = await account("Zed");
  backdate(zed.id);
  await openHome(zed.page);
  await appears(zed.page);
  await news(zed.page).getByRole("button", { name: "Back up now" }).click();
  await recoveryKey(zed.page).waitFor({ timeout: 8000 }).catch(() => {});
  check(
    "Back up now goes to You with the recovery key open",
    new URL(zed.page.url()).pathname === "/account" && (await recoveryKey(zed.page).isVisible()),
    zed.page.url(),
  );
  await until(async () => !zed.page.url().includes("back-up"));
  check("and the address goes back to plain You", !zed.page.url().includes("back-up"), zed.page.url());
  await zed.ctx.close();

  const ama = await account("Ama");
  await openHome(ama.page);
  check("someone new has nothing open by itself", await staysAway(ama.page));
  await ama.page.getByRole("link", { name: /Back up your account/ }).first().click();
  await recoveryKey(ama.page).waitFor({ timeout: 8000 }).catch(() => {});
  check("Home's Back up your account opens the recovery key too", await recoveryKey(ama.page).isVisible());
  await ama.ctx.close();

  const bo = await account("Bo");
  backdate(bo.id);
  await bo.page.goto(BASE + "/account", { waitUntil: "networkidle" });
  await bo.page.getByRole("button", { name: /^What.s new/ }).click();
  await appears(bo.page);
  await bo.page.keyboard.press("Escape");
  await news(bo.page).waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  await openHome(bo.page);
  check("read in You first, it doesn't open on Home", await staysAway(bo.page));
  await bo.ctx.close();

  const cy = await account("Cy");
  backdate(cy.id);
  const newPhone = await fresh({}, noFaceId);
  await newPhone.page.goto(BASE, { waitUntil: "networkidle" });
  await button(newPhone.page, "I already use Divvy").click();
  await signInWithKey(newPhone.page, cy.key);
  await newPhone.page.getByRole("heading", { name: "Home" }).first().waitFor({ timeout: 10000 }).catch(() => {});
  check(
    "signing in on a new phone, it waits: not over that visit",
    (await whoAmI(newPhone.page)) === cy.id && (await staysAway(newPhone.page)),
    (await text(newPhone.page)).slice(0, 200),
  );
  await newPhone.page.reload({ waitUntil: "networkidle" });
  check("but opens the next time Divvy does", await appears(newPhone.page));
  check(
    "without Back up now, since signing in with the key showed it works",
    (await news(newPhone.page).getByRole("button", { name: "Back up now" }).count()) === 0,
  );
  await newPhone.ctx.close();
  await cy.ctx.close();
  db.close();
} else {
  console.log("    skipped: needs a local server and DATABASE_URL");
}

// ---------------------------------------------------------------------------
console.log("\nA browser inside another app");
{
  const owner = await account("Uma");
  const invite = await owner.page.evaluate(async (id) => (await (await fetch(`/api/groups/${id}`)).json()).group.inviteCode, owner.groupId);
  const existing = await account("Vic");

  // No passkeys and no clipboard, as reported of browsers inside other apps.
  const limited = () => {
    Object.defineProperty(navigator, "credentials", { get: () => undefined });
    delete window.PublicKeyCredential;
    Object.defineProperty(navigator, "clipboard", { get: () => ({ writeText: () => Promise.reject(new Error("blocked")), readText: () => Promise.reject(new Error("blocked")) }) });
  };
  const whatsApp = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 WhatsApp/2.26.1";

  const { ctx, page } = await fresh({ userAgent: whatsApp }, limited);
  await page.goto(`${BASE}/join/${invite}`, { waitUntil: "networkidle" });
  check("it says whose browser this is, and what to do", /You’re in WhatsApp’s browser.*Open in browser/.test(await text(page)), (await text(page)).slice(0, 200));
  await button(page, "I already use Divvy").click();
  await page.waitForTimeout(500);
  check("no passkey button that can't work", (await button(page, "Sign in with Face ID or fingerprint").count()) === 0);
  check("the code is on screen", (await text(page)).includes(invite));
  await button(page, "Copy code").click();
  await page.getByText("Couldn't copy").first().waitFor({ timeout: 3000 }).catch(() => {});
  check("Copy code says when it can't", (await page.getByText("Couldn't copy").count()) > 0);
  await button(page, "Sign in with a recovery key").click();
  await page.getByPlaceholder("dvy_…").fill(existing.key);
  await button(page, "Sign in", { exact: true }).first().click();
  await page.getByText("Joining as").waitFor({ timeout: 8000 }).catch(() => {});
  check("a recovery key still works there", (await text(page)).includes("Joining as Vic"));
  await ctx.close();
  await existing.ctx.close();

  const newcomer = await fresh({ userAgent: whatsApp }, limited);
  await newcomer.page.goto(BASE, { waitUntil: "networkidle" });
  check("the welcome screen says so too", /You’re in WhatsApp’s browser/.test(await text(newcomer.page)));
  await newcomer.page.goto(`${BASE}/join/${invite}`, { waitUntil: "networkidle" });
  await button(newcomer.page, /new to Divvy/).click();
  await newcomer.page.getByPlaceholder("Priya").fill("Wren");
  await button(newcomer.page, /^Join /).click();
  await button(newcomer.page, "Save a recovery key").waitFor({ timeout: 15000 }).catch(() => {});
  check("someone new is still asked to protect the account", await button(newcomer.page, "Save a recovery key").isVisible());
  check("without offering a passkey it can't make", (await button(newcomer.page, "Use Face ID or fingerprint").count()) === 0);
  await newcomer.ctx.close();
  await owner.ctx.close();
}

{
  const { ctx, page } = await fresh({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });
  await page.goto(BASE, { waitUntil: "networkidle" });
  check("in Safari itself it says nothing", !/browser, and Divvy may not/.test(await text(page)));
  await ctx.close();
  const installed = await fresh({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148" }, homeScreen);
  await installed.page.goto(BASE, { waitUntil: "networkidle" });
  check("nor in the home-screen app, which doesn't call itself Safari either", !/browser, and Divvy may not/.test(await text(installed.page)));
  await installed.ctx.close();
}

// ---------------------------------------------------------------------------
console.log("\nI can't get in (SIGN-IN-PLAN 6.1)");
{
  const { ctx, page } = await fresh();
  await page.goto(BASE, { waitUntil: "networkidle" });
  const link = () => button(page, "I can’t get in");
  check("a new visitor sees \"Something wrong?\", not \"I can't get in\"", (await button(page, "Something wrong? Tell us").isVisible()) && (await link().count()) === 0);
  await button(page, "I already use Divvy").click();
  check("with the ways to sign in showing, it says \"I can't get in\"", (await link().isVisible()) && (await button(page, "Something wrong? Tell us").count()) === 0);
  await link().click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("heading", { name: "Can’t get in?" }).waitFor({ timeout: 5000 }).catch(() => {});
  const words = await sheet.innerText().catch(() => "");
  check("it opens \"Can't get in?\"", words.includes("Can’t get in?"), words.slice(0, 200));
  check("which first says how to use another device", words.includes("You, Your devices, Add another device"));
  check("then that whoever runs Divvy can let them back in", words.includes("can let you back in once they’ve checked it’s you"));
  check("with no phone number or name of theirs", !/\+?\d[\d ]{6,}/.test(words) && !words.includes("Pratik"));
  check("and the keyboard waits, so it doesn't cover the words", await page.evaluate(() => document.activeElement?.tagName !== "TEXTAREA"));
  const box = page.getByPlaceholder("I’m Sam from the Lisbon trip. Text me on…");
  check("it asks for a name and a way to reach them", (await sheet.getByText("Your name, and how to reach you").count()) > 0 && (await box.count()) === 1);
  const sent = page.waitForRequest((request) => request.url().endsWith("/api/reports") && request.method() === "POST");
  await box.fill("I'm Uma from the Lisbon trip, I lost my phone");
  await button(page, "Send").click();
  const body = JSON.parse((await sent).postData() ?? "{}");
  check("it's sent marked as someone who can't get in", body.cantGetIn === true, JSON.stringify(body).slice(0, 160));
  await page.getByText("Sent. They’ll be in touch.").first().waitFor({ timeout: 5000 }).catch(() => {});
  check("and says they'll be in touch", (await page.getByText("Sent. They’ll be in touch.").count()) > 0);
  const odd = await page.evaluate(async () => (await fetch("/api/reports", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "hi", path: "/", cantGetIn: "yes" }) })).status);
  check("the mark is only ever yes or no", odd === 422, String(odd));

  await button(page, "Sign in with a recovery key").click();
  check("the recovery key screen has it", await link().isVisible());
  check("and no longer says an account can't be got back", !(await text(page)).includes("can’t be got back"));
  await page.getByRole("button", { name: "Back", exact: true }).click();
  check("Back keeps the ways to sign in open", await button(page, "Sign in with a code").waitFor({ timeout: 5000 }).then(() => true, () => false));
  await button(page, "Sign in with a code").click();
  check("so does the sign-in code screen", await link().isVisible());
  await page.getByRole("button", { name: "Back", exact: true }).click();
  check("and Back from there does too", await button(page, "Sign in with a recovery key").waitFor({ timeout: 5000 }).then(() => true, () => false));
  await ctx.close();

  // Signed in here before: the welcome screen leads with signing in.
  const back = await fresh({}, () => localStorage.setItem("divvy-signed-in-here", "1"));
  await back.page.goto(BASE, { waitUntil: "networkidle" });
  await back.page.getByText("Already use Divvy? Sign back in.").waitFor({ timeout: 8000 }).catch(() => {});
  check("signed in here before, the welcome screen has it too", await button(back.page, "I can’t get in").isVisible());
  await back.ctx.close();

  // The invite page, for someone who already uses Divvy.
  const host = await account("Vic");
  const code = await host.page.evaluate(async (id) => (await (await fetch(`/api/groups/${id}`)).json()).group.inviteCode, host.groupId);
  await host.ctx.close();
  const invited = await fresh();
  await invited.page.goto(`${BASE}/join/${code}`, { waitUntil: "networkidle" });
  await button(invited.page, "I already use Divvy").click();
  const there = () => button(invited.page, "I can’t get in");
  check("the invite page's sign-in choices have it", await there().isVisible({ timeout: 8000 }).catch(() => false));
  await button(invited.page, "Sign in with a recovery key").click();
  check("so does its recovery key view", await there().isVisible());
  await invited.page.getByRole("button", { name: "Back", exact: true }).click();
  await button(invited.page, "Sign in with a code").click();
  check("and its code view", await there().isVisible());
  await there().click();
  await invited.page.getByRole("heading", { name: "Can’t get in?" }).waitFor({ timeout: 5000 }).catch(() => {});
  check("where it opens the same form", (await invited.page.getByRole("heading", { name: "Can’t get in?" }).count()) > 0);
  await invited.ctx.close();
}

// ---------------------------------------------------------------------------
console.log("\nLet back in from the server (SIGN-IN-PLAN 6.2, LET-IN.md)");
if (/localhost|127\.0\.0\.1/.test(BASE) && process.env.DATABASE_URL) {
  const require = createRequire(path.join(process.cwd(), "package.json"));
  const Database = require("better-sqlite3");
  let file = process.env.DATABASE_URL.replace(/^file:/, "").split("?")[0];
  if (!file.startsWith("/") && !/^[A-Za-z]:/.test(file)) file = path.join("prisma", file);
  // The script itself, as it's run on the server: find, then make.
  const letIn = (...args) => execFileSync(process.execPath, ["scripts/let-in.mjs", ...args], { encoding: "utf8", env: process.env, stdio: ["ignore", "pipe", "pipe"] });
  const codeIn = (printed) => printed.match(/^ {4}([a-z0-9]{4}-[a-z0-9]{4})$/m)?.[1] ?? null;
  const claim = (page, code) =>
    page.evaluate(async (c) => (await fetch(`/api/identity/link/${c}/claim`, { method: "POST" })).status, code);

  const name = `Ines ${Date.now().toString(36)}`;
  const owner = await account(name);
  const found = letIn("find", name);
  check("find shows the account, with its id", found.includes(`  id: ${owner.id}`), found.slice(0, 300));
  check("and what tells it apart", found.includes(`groups: ${name}'s flat`) && found.includes("no passkey, a recovery key, signed in on 1 device"), found);
  check("including that it was never let in this way", found.includes("let in this way before: never"));
  check("find changes nothing", !(letIn("find", name).includes("before: 1")));

  let refused = "";
  try {
    letIn("make", owner.id, "lost");
  } catch (error) {
    refused = String(error.stderr);
  }
  check("make won't run without a proper reason", refused.includes("Say why, in a few words"), refused);

  const first = codeIn(letIn("make", owner.id, "Situations test: an older code, replaced"));
  const made = letIn("make", owner.id, "Situations test: asked in the group chat, checked by voice");
  const code = codeIn(made);
  check("make prints a code", Boolean(first) && Boolean(code) && first !== code, made);
  check("says it works once, for 5 minutes", made.includes("It works once, for the next 5 minutes"));
  check("says what to tell them", made.includes('tap "Sign in with a code"') && made.includes('tap "I already use Divvy" first'));
  check("and says it was recorded", /Recorded as c[0-9a-f]{24}\./.test(made));

  const db = new Database(file);
  const records = db.prepare('SELECT "reason", "deviceLinkId", "usedAt" FROM "LetIn" WHERE "personId" = ? ORDER BY "createdAt"').all(owner.id);
  const stored = db.prepare('SELECT "codeHash" FROM "DeviceLink" WHERE "id" = ?').get(records.at(-1)?.deviceLinkId);
  check("both codes are on record, with their reasons", records.length === 2 && records[1].reason.startsWith("Situations test: asked"), JSON.stringify(records));
  check("and only a fingerprint of the code is kept", /^[0-9a-f]{64}$/.test(stored?.codeHash ?? "") && !stored.codeHash.includes(code.replace("-", "")));

  // As if they'd checked their recovery key once, then lost it.
  const keyChecked = (id) => db.prepare(`UPDATE "Credential" SET "checkedAt" = ? WHERE "personId" = ? AND "kind" = 'recovery'`).run(Date.now() - 86_400_000, id);
  const asksToBackUp = async (page) => {
    await page.goto(BASE, { waitUntil: "networkidle" });
    await page.waitForTimeout(1000);
    return (await text(page)).includes("Back up your account");
  };
  keyChecked(owner.id);
  check("with their key checked once, Home doesn't ask them to back up", !(await asksToBackUp(owner.page)));

  const phone = await fresh({}, () => {
    if (window.PublicKeyCredential) PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = async () => false;
  });
  await phone.page.goto(BASE, { waitUntil: "networkidle" });
  check("the replaced code no longer works", (await claim(phone.page, first)) !== 200);
  await button(phone.page, "I already use Divvy").click();
  await button(phone.page, "Sign in with a code").click({ timeout: 8000 });
  await phone.page.getByLabel("Your sign-in code").fill(code);
  await phone.page.getByRole("button", { name: "Sign in", exact: true }).click();
  await phone.page.getByText(`${name}'s flat`).first().waitFor({ timeout: 10000 }).catch(() => {});
  check("typed into \"Sign in with a code\", it signs them in", (await whoAmI(phone.page)) === owner.id);
  check("to everything they had", (await groupsOf(phone.page)) === 1);
  check("their other phone stays signed in", (await whoAmI(owner.page)) === owner.id);
  const used = db.prepare('SELECT "usedAt" FROM "LetIn" WHERE "personId" = ? ORDER BY "createdAt"').all(owner.id);
  check("the record says the code was used, and the replaced one wasn't", used[0].usedAt === null && used[1].usedAt !== null, JSON.stringify(used));
  check("once in, Home asks them to back up again, since that key is lost", await asksToBackUp(phone.page));

  const again = await fresh();
  await again.page.goto(BASE, { waitUntil: "networkidle" });
  check("the code works only once", (await claim(again.page, code)) !== 200);
  const late = codeIn(letIn("make", owner.id, "Situations test: one left to run out"));
  db.prepare('UPDATE "DeviceLink" SET "expiresAt" = ? WHERE "id" = (SELECT "deviceLinkId" FROM "LetIn" WHERE "personId" = ? ORDER BY "createdAt" DESC LIMIT 1)').run(Date.now() - 1000, owner.id);
  check("and not once its 5 minutes are up", (await claim(again.page, late)) !== 200);
  check("find then shows they were let in this way before", letIn("find", name).includes("let in this way before: 3 times"));

  // A code made this way also works in Combine two accounts, like any other.
  const recordsOf = (id) => db.prepare('SELECT "usedAt" FROM "LetIn" WHERE "personId" = ? ORDER BY "createdAt"').all(id);
  const keep = await account(`${name} too`);
  const forCombine = codeIn(letIn("make", owner.id, "Situations test: combining into the other account"));
  keyChecked(owner.id);
  const combined = await keep.page.evaluate(
    async (proof) => (await fetch("/api/identity/combine", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ proof, confirm: true }) })).status,
    forCombine,
  );
  const moved = recordsOf(keep.id);
  check("combining accounts with it marks it used", combined === 200 && moved.at(-1)?.usedAt != null, `${combined} ${JSON.stringify(moved)}`);
  check("and the records go with the account that stays", moved.length === 4 && recordsOf(owner.id).length === 0, JSON.stringify(moved));
  check("but the lost key that came with them doesn't count as a backup", await asksToBackUp(keep.page));
  const deleted = await keep.page.evaluate(
    async (recoveryKey) => (await fetch("/api/identity/account", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ recoveryKey }) })).status,
    keep.key,
  );
  check("deleting the account deletes them", deleted === 200 && recordsOf(keep.id).length === 0, `${deleted} ${recordsOf(keep.id).length}`);
  await keep.ctx.close();
  db.close();
  await again.ctx.close();
  await phone.ctx.close();
  await owner.ctx.close();
} else {
  console.log("    skipped: needs a local server and DATABASE_URL");
}

// ---------------------------------------------------------------------------
// The rules are unit tested (src/server/__tests__/help.test.ts). This is the
// whole thing on a real server: Sam's old phone, two friends and a new phone.
// Every screen is real: the friends' (7.3), the new phone's (7.4) and Sam's old
// phone's (7.5).
console.log("\nGetting back in with friends (FRIENDS-PLAN)");
if (/localhost|127\.0\.0\.1/.test(BASE) && process.env.DATABASE_URL) {
  const require = createRequire(path.join(process.cwd(), "package.json"));
  let file = process.env.DATABASE_URL.replace(/^file:/, "").split("?")[0];
  if (!file.startsWith("/") && !/^[A-Za-z]:/.test(file)) file = path.join("prisma", file);
  const db = new (require("better-sqlite3"))(file);
  const ask = (page, url, body = {}, method = "POST") =>
    page.evaluate(
      async ([u, b, m]) => {
        const r = await fetch(u, { method: m, headers: { "Content-Type": "application/json" }, body: m === "GET" ? undefined : JSON.stringify(b) });
        return { status: r.status, ...(await r.json().catch(() => ({}))) };
      },
      [url, body, method],
    );
  /** Everyone in a group has been in it, and done what they did there, 31 days longer. */
  const aMonthLater = (groupId) => {
    const month = 31 * 86_400_000;
    db.prepare('UPDATE "Membership" SET "joinedAt" = "joinedAt" - ?, "presentSince" = "presentSince" - ? WHERE "groupId" = ?').run(month, month, groupId);
    db.prepare('UPDATE "Activity" SET "createdAt" = "createdAt" - ? WHERE "groupId" = ?').run(month, groupId);
  };
  const waitOver = (personId) => db.prepare('UPDATE "HelpRequest" SET "readyAt" = ? WHERE "personId" = ? AND "doneAt" IS NULL AND "stoppedAt" IS NULL').run(Date.now() - 1000, personId);

  const tag = Date.now().toString(36);
  const sam = await account(`Sam ${tag}`);
  const priya = await account(`Priya ${tag}`);
  const ravi = await account(`Ravi ${tag}`);
  const invite = (await ask(sam.page, `/api/groups/${sam.groupId}`, {}, "GET")).group.inviteCode;
  for (const friend of [priya, ravi]) await ask(friend.page, `/api/invite/${invite}/join`);

  const tooSoon = await ask(priya.page, "/api/help/codes", { personId: sam.id });
  check("someone who joined today can't help", tooSoon.status === 403 && tooSoon.error.includes("30 days"), JSON.stringify(tooSoon));
  aMonthLater(sam.groupId);

  const lost = await fresh();
  await lost.page.goto(BASE, { waitUntil: "networkidle" });
  check("signed out, nobody can make a code", (await ask(lost.page, "/api/help/codes", { personId: sam.id })).status === 401);
  // Priya, from the group's settings.
  const dialog = priya.page.locator('[role="dialog"]').last();
  const focusedText = () => priya.page.evaluate(() => document.activeElement?.textContent ?? "");
  await priya.page.goto(`${BASE}/groups/${sam.groupId}`, { waitUntil: "networkidle" });
  await button(priya.page, "Group settings").click();
  await button(priya.page, /^Help someone get back in/).click();
  await priya.page.getByRole("heading", { name: "Who needs help?" }).waitFor({ timeout: 8000 });
  check("Priya picks who it's for, and she isn't on the list", (await dialog.getByRole("listitem").count()) === 2 && !(await dialog.innerText()).includes(priya.name), await dialog.innerText());
  await dialog.getByRole("button", { name: sam.name }).click();
  check("she's asked whether she's spoken to them", (await dialog.innerText()).includes("A message from a new number isn’t enough") && (await focusedText()).includes("Only do this if"), await focusedText());
  check("with no code made yet", db.prepare('SELECT count(*) n FROM "HelpCode" WHERE "personId" = ?').get(sam.id).n === 0);
  await dialog.getByRole("button", { name: "I’ve spoken to them" }).click();
  await dialog.getByText("It works once, for the next 15 minutes").waitFor({ timeout: 8000 });
  const one = { code: (await dialog.locator("p.font-mono span").first().innerText()).trim() };
  check("after a month, Priya gets a code to read out", /^[0-9]{3} [0-9]{3} [0-9]{3}$/.test(one.code), one.code);
  const aloud = one.code.split(" ").map((three) => three.split("").join(" ")).join(", ");
  check("a screen reader gets it digit by digit", (await focusedText()).includes(`The code is ${aloud}`), await focusedText());
  check("there's no Copy button", (await dialog.getByRole("button", { name: /copy/i }).count()) === 0);
  check("it isn't a sign-in code", (await ask(lost.page, `/api/identity/link/${encodeURIComponent(one.code)}/claim`)).status === 404);

  // Sam's new phone, from "I can't get in".
  const titled = (page, name) => page.getByRole("heading", { name }).waitFor({ timeout: 8000 }).then(() => true, () => false);
  const secretOn = (page) => page.evaluate(() => localStorage.getItem("divvy-help-request"));
  const typeCode = async (page, code) => {
    await page.getByLabel("The code they read you").fill(code);
    await button(page, "Continue").click();
  };
  await button(lost.page, "I already use Divvy").click();
  await button(lost.page, "I can’t get in").click();
  await button(lost.page, /^Get back in with friends/).click({ timeout: 8000 });
  check("\"I can't get in\" leads to getting back in with friends", await titled(lost.page, "Get back in with friends"));
  check("which says who to call and what they tap", (await text(lost.page)).includes("tap Help someone get back in"));
  check("the keyboard waits, and a screen reader starts at the heading", await lost.page.evaluate(() => document.activeElement?.tagName === "H1"));
  await lost.page.getByLabel("The code they read you").fill("482 719");
  check("half a code can't be sent", await button(lost.page, "Continue").isDisabled());
  await typeCode(lost.page, one.code === "000 000 000" ? "000 000 001" : "000 000 000");
  const wrong = lost.page.locator("#help-code-problem");
  await wrong.filter({ hasText: "doesn't work" }).waitFor({ timeout: 8000 }).catch(() => {});
  check("a wrong code says so", (await wrong.innerText()).includes("That code doesn't work"), await wrong.innerText());
  await typeCode(lost.page, one.code);
  check("the right one asks for one more, and says whose it was", (await titled(lost.page, "Now one more code")) && (await text(lost.page)).includes(priya.name));
  const secret = await secretOn(lost.page);

  // Sam's old phone.
  const card = (page) => page.getByRole("heading", { name: "Someone is getting into your account" });
  const home = async (page) => {
    await page.goto(BASE, { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: "Groups" }).waitFor({ timeout: 8000 }).catch(() => {});
    return (await card(page).count()) > 0;
  };
  check("Sam's old phone is warned on Home, and told who's helping", (await home(sam.page)) && (await text(sam.page)).includes(`${priya.name}`) && (await text(sam.page)).includes("With a code from one more person"), (await text(sam.page)).slice(0, 300));
  check("nobody else is", !(await home(priya.page)));
  await button(sam.page, "That’s me").click();
  check("\"That's me\" hides it", (await card(sam.page).count()) === 0);
  await button(sam.page, "Undo").click();
  check("and can be undone", (await card(sam.page).count()) === 1);
  await button(sam.page, "That’s me").click();
  check("hidden, it stays hidden there", !(await home(sam.page)));
  await lost.page.reload({ waitUntil: "networkidle" });
  check("closing Divvy and opening it again comes back to that", await titled(lost.page, "Now one more code"));
  const two = await ask(ravi.page, "/api/help/codes", { personId: sam.id });
  // As a phone set to Arabic types it.
  await typeCode(lost.page, two.code.replace(/[0-9]/g, (digit) => String.fromCharCode(0x660 + Number(digit))));
  check("with Ravi's, in Arabic digits, it says when Sam can get in", await titled(lost.page, /^You can get in at/));
  const waiting = (await ask(lost.page, "/api/help/requests/state", { secret })).state;
  const wait = Date.parse(waiting?.readyAt) - Date.now();
  check("which is in an hour", waiting?.status === "waiting" && wait > 59 * 60_000 && wait <= 60 * 60_000, JSON.stringify(waiting));
  check("and can't sign in before that", (await ask(lost.page, "/api/help/requests/claim", { secret })).status === 422 && (await whoAmI(lost.page)) === null);
  const other = await fresh();
  await other.page.goto(BASE, { waitUntil: "networkidle" });
  check("another phone can't use it", (await ask(other.page, "/api/help/requests/claim", { secret: "dvy_guess" })).status === 404);
  waitOver(sam.id);
  await lost.page.reload({ waitUntil: "networkidle" });
  // Past the Face ID offer, on a machine that has it.
  await button(lost.page, "Not now").click({ timeout: 3000 }).catch(() => {});
  await lost.page.getByRole("link", { name: "Friends" }).first().waitFor({ timeout: 8000 }).catch(() => {});
  check("opened after that, the new phone signs itself in to Sam's account", (await whoAmI(lost.page)) === sam.id && (await text(lost.page)).includes("Back up your account"), (await text(lost.page)).slice(0, 200));
  check("and keeps nothing that could do it again", (await secretOn(lost.page)) === null);
  check("with Sam's old phone still signed in", (await whoAmI(sam.page)) === sam.id);
  check("once only", (await ask(other.page, "/api/help/requests/claim", { secret })).status === 422);
  const chain = await ask(lost.page, "/api/help/codes", { personId: priya.id });
  check("someone just let in can't help the next person", chain.status === 403 && chain.error.includes("Friends let you back in"), JSON.stringify(chain));

  // Again, from an invite, and this time Sam's old phone says no.
  await other.page.goto(`${BASE}/join/${invite}`, { waitUntil: "networkidle" });
  await button(other.page, "I already use Divvy").click();
  await button(other.page, "I can’t get in").click();
  await button(other.page, /^Get back in with friends/).click({ timeout: 8000 });
  check("the invite page leads there too", (await titled(other.page, "Get back in with friends")) && new URL(other.page.url()).pathname === "/" && !other.page.url().includes("back-in"), other.page.url());
  await typeCode(other.page, (await ask(priya.page, "/api/help/codes", { personId: sam.id })).code);
  await titled(other.page, "Now one more code");
  const badSecret = await secretOn(other.page);
  const unused = await ask(ravi.page, "/api/help/codes", { personId: sam.id });
  check("the next time someone tries, the warning is back", await home(sam.page));
  await button(sam.page, "Stop it").click();
  await sam.page.getByText("Stopped. They can’t sign in.").first().waitFor({ timeout: 8000 }).catch(() => {});
  await card(sam.page).waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
  check("a device of Sam's can stop it, and the warning goes", (await text(sam.page)).includes("Stopped. They can’t sign in.") && (await card(sam.page).count()) === 0);
  check("stopping it again finds nothing to stop", (await ask(sam.page, "/api/help/stop")).stopped === false);
  await other.page.reload({ waitUntil: "networkidle" });
  check("the new phone is told", (await titled(other.page, "One of your devices stopped this")) && (await button(other.page, "Write to them").isVisible()));
  await other.page.reload({ waitUntil: "networkidle" });
  check("once, and after that Divvy opens as usual", (await secretOn(other.page)) === null && !(await text(other.page)).includes("stopped this"));
  check("a code not typed in yet stops working", (await ask(other.page, "/api/help/requests", { code: unused.code, secret: badSecret })).status >= 400);
  // Ravi, from Sam's page under Friends.
  await ravi.page.goto(`${BASE}/friends/${sam.id}`, { waitUntil: "networkidle" });
  await button(ravi.page, "Friend settings").click();
  await button(ravi.page, /get back in/).click();
  await button(ravi.page, "I’ve spoken to them").click({ timeout: 8000 });
  const blocked = await ravi.page.locator('[role="dialog"] [role="alert"]').innerText({ timeout: 8000 }).catch(() => "");
  check("and friends can't try again for 7 days, which their screen says", blocked.includes("stopped this in the last 7 days"), blocked);
  const shown = execFileSync(process.execPath, ["scripts/let-in.mjs", "find", sam.name], { encoding: "utf8", env: process.env });
  check("find on the server shows both", shown.includes("let in by friends: 1 time, and stopped by one of their devices 1 time"), shown);

  // A group's owner can't clear the others away to be the only helper.
  const owner = await account(`Olga ${tag}`);
  const [tom, una] = [await account(`Tom ${tag}`), await account(`Una ${tag}`)];
  const theirs = (await ask(owner.page, `/api/groups/${owner.groupId}`, {}, "GET")).group.inviteCode;
  for (const friend of [tom, una]) await ask(friend.page, `/api/invite/${theirs}/join`);
  aMonthLater(owner.groupId);
  const removed = await ask(owner.page, `/api/groups/${owner.groupId}/members/${una.id}`, {}, "DELETE");
  const only = await ask(owner.page, "/api/help/codes", { personId: tom.id });
  check("an owner who takes the others out of a group isn't enough alone", removed.status === 200 && only.status === 403 && only.error.includes("takes two people"), JSON.stringify(only));
  // Put back in, Una's 30 days start again.
  await ask(owner.page, `/api/groups/${owner.groupId}/members`, { personId: una.id });
  const back = await ask(una.page, "/api/help/codes", { personId: tom.id });
  check("and someone put back in a group starts their 30 days again", back.status === 403 && back.error.includes("30 days"), JSON.stringify(back));

  db.close();
  for (const phone of [sam, priya, ravi, lost, other, owner, tom, una]) await phone.ctx.close();
} else {
  console.log("    skipped: needs a local server and DATABASE_URL");
}

// ---------------------------------------------------------------------------
console.log("\nSomething wrong? Tell us");
{
  // Signed out, from the welcome screen: not getting in is often the problem.
  const { ctx, page } = await fresh();
  await page.goto(BASE, { waitUntil: "networkidle" });
  await button(page, "Something wrong? Tell us").click();
  await page.getByPlaceholder("I tapped the invite link and…").fill("I can't find my recovery key");
  await button(page, "Send").click();
  await page.getByText("Sent. Thank you.").first().waitFor({ timeout: 5000 }).catch(() => {});
  check("someone signed out can send one", (await page.getByText("Sent. Thank you.").count()) > 0);
  await ctx.close();

  const sender = await account("Xan");
  await sender.page.goto(`${BASE}/account`, { waitUntil: "networkidle" });
  await button(sender.page, /Something wrong\?/).click({ timeout: 8000 });
  await sender.page.getByPlaceholder("I tapped the invite link and…").fill("The total on Home looks wrong");
  await button(sender.page, "Send").click();
  await sender.page.getByText("Sent. Thank you.").first().waitFor({ timeout: 5000 }).catch(() => {});
  check("so can someone signed in, from the You tab", (await sender.page.getByText("Sent. Thank you.").count()) > 0);
  const empty = await sender.page.evaluate(async () => (await fetch("/api/reports", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "  ", path: "/" }) })).status);
  check("an empty one is refused", empty === 422, String(empty));
  const peek = await sender.page.evaluate(async () => (await fetch("/api/reports")).status);
  check("and nobody but the reader can read them", peek === 403, String(peek));

  const reader = process.env.DIVVY_REPORTS_TO;
  if (reader && /localhost|127\.0\.0\.1/.test(BASE) && process.env.DATABASE_URL) {
    const require = createRequire(path.join(process.cwd(), "package.json"));
    const Database = require("better-sqlite3");
    let file = process.env.DATABASE_URL.replace(/^file:/, "").split("?")[0];
    if (!file.startsWith("/") && !/^[A-Za-z]:/.test(file)) file = path.join("prisma", file);
    const owner = await account("Owner");
    const db = new Database(file);
    db.prepare('UPDATE "Person" SET "inviteCode" = ? WHERE "id" = ?').run(reader, owner.id);
    db.close();
    await owner.page.goto(`${BASE}/account`, { waitUntil: "networkidle" });
    await owner.page.getByText("Reports people sent").click({ timeout: 8000 });
    await owner.page.getByText("The total on Home looks wrong").waitFor({ timeout: 8000 }).catch(() => {});
    const list = await text(owner.page);
    check("the reader sees them, newest first", list.indexOf("The total on Home looks wrong") > -1 && list.indexOf("The total on Home looks wrong") < list.indexOf("I can't find my recovery key"), list.slice(0, 300));
    check("with who sent it, or that they weren't signed in", list.includes("Xan") && list.includes("Someone not signed in"));
    check("and which screen it came from", list.includes("/account"));
    await owner.ctx.close();
  } else {
    console.log("    the reader's view skipped: needs DIVVY_REPORTS_TO, a local server and DATABASE_URL");
  }
  await sender.ctx.close();
}

check("no errors in the browser console", errors.length === 0, errors.slice(0, 3).join(" / "));
console.log(`\n${passed} passed, ${failed} failed`);
await browser.close();
process.exit(failed ? 1 : 0);
