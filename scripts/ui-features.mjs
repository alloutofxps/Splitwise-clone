/**
 * The Splitwise-parity features, driven through the real screens:
 * a group's usual split, paying in another currency, importing a Splitwise
 * export and reading a receipt photo on the phone.
 *
 *   node scripts/ui-features.mjs http://localhost:3000
 */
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

const browser = await chromium.launch(
  process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
);
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => {
  if (m.type() === "error" && !/401 \(Unauthorized\)/.test(m.text())) errors.push(m.text());
});

await page.goto(BASE, { waitUntil: "networkidle" });
const seed = await page.evaluate(async () => {
  const post = (p, b, method = "POST") =>
    fetch(p, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.json());
  const made = await post("/api/identity", { displayName: "Priya", defaultCurrency: "EUR" });
  const me = made.me;
  sessionStorage.removeItem("divvy-recovery-key");
  // Its key shown to work, so Home has no "Back up your account" (server/way-back.ts).
  await post("/api/identity/recovery/check", { recoveryKey: made.recoveryKey });
  const group = (await post("/api/groups", { name: "Flat", currency: "EUR", placeholderNames: ["Jules"] })).group;
  const detail = await (await fetch(`/api/groups/${group.id}`)).json();
  const jules = detail.group.members.find((m) => m.displayName === "Jules").id;
  await post("/api/expenses", {
    groupId: group.id, description: "Electricity", amount: "4000", currency: "EUR", splitMode: "EQUAL",
    payers: [{ personId: jules, amount: "4000" }],
    splits: [{ personId: me.id, amount: "2000" }, { personId: jules, amount: "2000" }],
  });
  return { groupId: group.id, meId: me.id, jules };
});

const sheet = () => page.locator('[role="dialog"]').last();
const groupDetail = () =>
  page.evaluate(async (id) => (await (await fetch(`/api/groups/${id}`)).json()).group, seed.groupId);

// --- Usual split ------------------------------------------------------------
console.log("\nA group's usual split");
await page.goto(`${BASE}/groups/${seed.groupId}`, { waitUntil: "networkidle" });
await page.waitForTimeout(1500);
await page.getByRole("button", { name: "Group settings" }).click();
await page.waitForTimeout(700);
await page.getByRole("button", { name: /Usual split/ }).click();
await page.waitForTimeout(700);
await sheet().getByRole("radio", { name: "By percent" }).click();
await page.getByLabel("Percent for you").fill("60");
await page.getByLabel("Percent for Jules").fill("40");
if (process.env.SHOTS) {
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${process.env.SHOTS}/feature-1-usual-split.png` });
}
check("the screen adds it up as you type", (await sheet().innerText()).includes("Adds up to 100%"));
await sheet().getByRole("button", { name: "Save" }).click();
await page.waitForTimeout(1200);
const afterSave = await groupDetail();
check("saving stores 60/40", afterSave.defaultSplit?.mode === "PERCENT", JSON.stringify(afterSave.defaultSplit));
await page.keyboard.press("Escape");
await page.waitForTimeout(500);
await page.keyboard.press("Escape");
await page.waitForTimeout(500);
await page.getByRole("button", { name: "Add an expense" }).first().click();
await page.waitForTimeout(900);
const composerText = await sheet().innerText();
check("a new expense starts with the usual split", /By percent|Percent/i.test(composerText), composerText.slice(0, 200).replace(/\n/g, " | "));
check("and says why", composerText.includes("usual split"));
if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/feature-1b-composer.png` });
await page.keyboard.press("Escape");
await page.waitForTimeout(600);

// --- Paying in another currency ---------------------------------------------
console.log("\nPaying a euro debt in dollars");
await page.goto(`${BASE}/groups/${seed.groupId}`, { waitUntil: "networkidle" });
await page.waitForTimeout(1500);
await page.getByRole("button", { name: "Settle up" }).first().click();
await page.waitForTimeout(900);
await page.getByRole("button", { name: "Currency: EUR" }).click();
await page.waitForTimeout(700);
await page.getByPlaceholder("Search currencies").fill("USD");
await page.waitForTimeout(400);
await page.getByRole("button", { name: /USD/ }).first().click();
await page.waitForTimeout(2500);
const settleText = await sheet().innerText();
if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/feature-2-pay-in-dollars.png` });
check("the amount switches to dollars", /\$|USD/.test(settleText), settleText.slice(0, 220).replace(/\n/g, " | "));
check("and shows what it comes to in euros", /≈\s*€20\.00/.test(settleText), settleText.match(/≈[^|\n]*/)?.[0] ?? "");
await sheet().getByRole("button", { name: "Save payment" }).click().catch(() => {});
await page.getByRole("button", { name: "Save payment" }).click().catch(() => {});
await page.waitForTimeout(2000);
const afterPay = await groupDetail();
check("paying it clears the debt exactly", (afterPay.balances.net[seed.meId] ?? "0") === "0", JSON.stringify(afterPay.balances.net));

// --- Importing from Splitwise -----------------------------------------------
console.log("\nImporting from Splitwise");
const csv = [
  "Date,Description,Category,Cost,Currency,Priya,Ravi,Sam",
  "2026-05-01,Airbnb,Hotel,300.00,EUR,200.00,-100.00,-100.00",
  "2026-05-02,Lunch,Dining out,45.00,EUR,-15.00,30.00,-15.00",
  "2026-05-03,Ravi paid Priya,Payment,50.00,EUR,-50.00,50.00,0.00",
  "",
  "2026-05-31,Total balance, , ,EUR,135.00,-20.00,-115.00",
].join("\n");
await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForTimeout(1200);
await page.getByRole("button", { name: /^(New group|New|Start a group)$/ }).first().click();
await page.waitForTimeout(800);
await page.getByRole("button", { name: /Have this group in Splitwise/ }).click();
await page.waitForTimeout(800);
await sheet().locator('input[type="file"]').setInputFiles({ name: "lisbon-trip_2026-06-01_export.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
await page.waitForTimeout(900);
const preview = await sheet().innerText();
if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/feature-3-import.png` });
check("the preview counts what's in the file", /2\s*expenses and\s*1\s*payment/.test(preview.replace(/\n/g, " ")), preview.slice(0, 260).replace(/\n/g, " | "));
check("it names the group after the file", (await sheet().locator("input:not([type=file])").first().inputValue()) === "Lisbon trip");
check("it guesses which name is you", (await sheet().getByRole("radio", { name: /Priya/ }).getAttribute("aria-checked")) === "true");
await sheet().getByRole("button", { name: /Import 3 items/ }).click().catch(() => {});
await page.getByRole("button", { name: /Import 3 items/ }).click().catch(() => {});
await page.waitForURL(/\/groups\//, { timeout: 15000 }).catch(() => {});
await page.waitForTimeout(1500);
check("importing opens the new group", /\/groups\//.test(page.url()), page.url());
const importedText = await page.locator("main").innerText();
check("with Priya owed €135, as in Splitwise", importedText.includes("135.00"), importedText.slice(0, 200).replace(/\n/g, " | "));

// --- Reading a receipt --------------------------------------------------------
console.log("\nReading a receipt photo");
const receiptPage = await ctx.newPage();
await receiptPage.setViewportSize({ width: 420, height: 640 });
await receiptPage.setContent(`<body style="margin:0;background:#fff">
  <div id="r" style="width:380px;padding:24px;font:22px/1.5 'Courier New',monospace;color:#111;background:#fff">
  <div style="text-align:center;font-weight:bold;font-size:26px">CAFE LISBOA</div>
  <div style="text-align:center">Rua Augusta 120</div><br>
  <div>Pastel de nata&nbsp;&nbsp;&nbsp;&nbsp;3.00</div>
  <div>Galao&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;1.80</div>
  <div>Tosta mista&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;4.50</div>
  <div>Agua&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;1.20</div><br>
  <div style="font-weight:bold">TOTAL&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;10.50</div>
  </div></body>`);
const photo = await receiptPage.locator("#r").screenshot({ type: "jpeg", quality: 92 });
await receiptPage.close();

await page.goto(`${BASE}/groups/${seed.groupId}`, { waitUntil: "networkidle" });
await page.waitForTimeout(1500);
await page.getByRole("button", { name: "Add an expense" }).first().click();
await page.waitForTimeout(900);
await sheet().getByRole("button", { name: /^Receipt/ }).click();
await page.waitForTimeout(700);
await sheet().locator('input[type="file"]:not([capture])').setInputFiles({ name: "receipt.jpg", mimeType: "image/jpeg", buffer: photo });
await page.waitForTimeout(1500);
await page.getByRole("button", { name: "Read receipt" }).first().click();
const started = Date.now();
await page.getByText("Read the receipt").first().waitFor({ timeout: 90000 }).catch(() => {});
console.log(`    (reading took ${((Date.now() - started) / 1000).toFixed(1)}s, including the first download)`);
await page.waitForTimeout(800);
const amount = await page.getByLabel("Amount").first().inputValue().catch(() => "");
check("reading the photo fills in the total", amount === "10.50", `amount field: "${amount}"`);
const description = await page.getByPlaceholder("What was it for?").inputValue().catch(() => "");
check("and the shop's name", /cafe lisboa/i.test(description), `description: "${description}"`);
if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/feature-4-receipt.png` });
check("and offers to split it by item", (await page.getByRole("button", { name: "Split by item" }).count()) > 0);
if ((await page.getByRole("button", { name: "Split by item" }).count()) > 0) {
  await page.getByRole("button", { name: "Split by item" }).click();
  await page.waitForTimeout(900);
  // Item names sit in text fields, which innerText doesn't include.
  const names = await sheet()
    .locator("input")
    .evaluateAll((els) => els.map((el) => el.value).filter((v) => /[a-z]{3}/i.test(v)));
  check("which fills in the item lines", names.some((n) => /pastel|tosta|galao|agua/i.test(n)), JSON.stringify(names));
}

// --- Panels on top of panels -----------------------------------------------
console.log("\nEscape and the settle-up amount");
await page.evaluate(async (s) => {
  await fetch("/api/expenses", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      groupId: s.groupId, description: "Groceries", amount: "6000", currency: "EUR", splitMode: "EQUAL",
      payers: [{ personId: s.jules, amount: "6000" }],
      splits: [{ personId: s.meId, amount: "3000" }, { personId: s.jules, amount: "3000" }],
    }),
  });
}, seed);
await page.goto(`${BASE}/groups/${seed.groupId}`, { waitUntil: "networkidle" });
await page.waitForTimeout(1500);
await page.getByRole("button", { name: "Settle up" }).first().click();
await page.waitForTimeout(900);
const selected = await page.evaluate(() => {
  const el = document.activeElement;
  return el instanceof HTMLInputElement ? { value: el.value, length: (el.selectionEnd ?? 0) - (el.selectionStart ?? 0) } : null;
});
check("the amount opens ready to type, without a highlight", selected !== null && selected.value !== "" && selected.length === 0, JSON.stringify(selected));
await page.keyboard.type("7");
const replaced = await page.evaluate(() => (document.activeElement instanceof HTMLInputElement ? document.activeElement.value : null));
check("and the first key typed replaces it", replaced === "7", String(replaced));
await page.getByRole("button", { name: "Currency: EUR" }).click();
await page.waitForTimeout(700);
const pickerText = await sheet().innerText();
check("the currency list has no flag letters", !/[\u{1F1E6}-\u{1F1FF}]/u.test(pickerText) && pickerText.includes("€"), pickerText.slice(0, 120).replace(/\n/g, " | "));
const openBefore = await page.locator('[role="dialog"]').count();
await page.keyboard.press("Escape");
await page.waitForTimeout(600);
const openAfter = await page.locator('[role="dialog"]').count();
check("Escape closes only the panel on top", openBefore === 2 && openAfter === 1, `${openBefore} then ${openAfter}`);
await page.keyboard.press("Escape");
await page.waitForTimeout(600);
check("and the next Escape closes the one below", (await page.locator('[role="dialog"]').count()) === 0);

// --- Undo, the row menu, and the invite code ---------------------------------
console.log("\nUndo and the row menu");
await page.goto(`${BASE}/groups/${seed.groupId}`, { waitUntil: "networkidle" });
await page.waitForTimeout(1500);
await page.getByRole("button", { name: "Add an expense" }).first().click();
await page.waitForTimeout(900);
await page.getByPlaceholder("What was it for?").fill("Undo me");
await page.getByLabel("Amount").first().fill("12");
await page.getByRole("button", { name: "Add expense" }).last().click();
// Waited for: the toast rises once the panel has finished leaving.
const undo = page.getByRole("button", { name: "Undo", exact: true });
const offered = await undo
  .first()
  .waitFor({ timeout: 6000 })
  .then(() => true)
  .catch(() => false);
check("adding an expense offers Undo", offered);
await undo.first().click().catch(() => {});
await page.waitForTimeout(2000);
const afterUndo = await page.evaluate(async (id) => {
  const ledger = await (await fetch(`/api/groups/${id}/expenses`)).json();
  return (ledger.items ?? []).some((item) => item.expense?.description === "Undo me");
}, seed.groupId);
check("and Undo takes it back out", afterUndo === false);

// Right-click is the desktop's long-press.
const row = page.getByRole("button", { name: /Groceries/ }).first();
await row.click({ button: "right" });
await page.waitForTimeout(700);
const menuText = await sheet().innerText().catch(() => "");
check("a row's menu offers Edit, Duplicate and Delete", /Edit/.test(menuText) && /Duplicate/.test(menuText) && /Delete/.test(menuText), menuText.slice(0, 80).replace(/\n/g, " | "));
await sheet().getByRole("button", { name: "Duplicate" }).click();
await page.waitForTimeout(1000);
const copyText = await page.getByPlaceholder("What was it for?").inputValue().catch(() => "");
check("Duplicate opens a new expense filled in from it", copyText === "Groceries", copyText);
await page.keyboard.press("Escape");
await page.waitForTimeout(600);

console.log("\nInviting in person");
await page.getByRole("button", { name: /^(Invite|Invite people)$/ }).first().click();
await page.waitForTimeout(1200);
const qr = await sheet().locator('[role="img"] svg').count();
check("the invite shows a QR code", qr > 0);

// Someone copies the whole invite, or just the link, into Join with a code.
console.log("\nPasting an invite into Join with a code");
{
  await page.evaluate(() => {
    navigator.share = (shared) => {
      window.__shared = shared.text;
      return Promise.resolve();
    };
  });
  await page.getByRole("button", { name: "Share invite" }).click();
  const message = await page.evaluate(() => window.__shared);
  const invite = /\/join\/(\S+)/.exec(message)?.[1];
  check("the invite tells people who already have Divvy what to do", /Already have Divvy\? Open it, tap Join and enter this code\./.test(message), message);
  check("with the link first and the code last", message.indexOf("/join/") < message.lastIndexOf(invite) && message.trim().endsWith(invite), message);

  const other = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await other.grantPermissions(["clipboard-read", "clipboard-write"]);
  const p = await other.newPage();
  p.on("pageerror", (error) => errors.push(error.message));
  await p.goto(BASE, { waitUntil: "networkidle" });
  await p.evaluate(() => fetch("/api/identity", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ displayName: "Pasting Person", defaultCurrency: "EUR" }) }));
  await p.goto(BASE, { waitUntil: "networkidle" });
  await p.getByRole("button", { name: "Join with a code" }).click({ timeout: 8000 });
  const box = p.getByPlaceholder("mango-tiger-42");
  const joinButton = p.getByRole("button", { name: /^Join (?!with a code)/ });

  await box.fill(message);
  check("the whole message comes down to the code", (await box.inputValue()) === invite, await box.inputValue());
  await joinButton.waitFor({ timeout: 5000 }).catch(() => {});
  check("and finds the group", await joinButton.isVisible());
  await box.fill(`${BASE}/join/${invite}`);
  check("so does just the link", (await box.inputValue()) === invite, await box.inputValue());
  await box.fill("mango-tiger-");
  check("and typing a code is left alone", (await box.inputValue()) === "mango-tiger-");

  const asked = [];
  p.on("request", (request) => {
    if (request.url().includes("/api/invite/")) asked.push(request.url());
  });
  await box.fill("");
  await p.evaluate(() => navigator.clipboard.writeText("my secret password"));
  await p.getByRole("button", { name: "Paste", exact: true }).click();
  await p.getByText("No invite code copied").waitFor({ timeout: 3000 }).catch(() => {});
  await p.waitForTimeout(600);
  check("Paste says when what's copied isn't an invite", await p.getByText("No invite code copied").first().isVisible());
  check("and sends none of it anywhere", asked.length === 0 && (await box.inputValue()) === "", asked.join(" "));

  await p.evaluate((text) => navigator.clipboard.writeText(text), message);
  await p.getByRole("button", { name: "Paste", exact: true }).click();
  await joinButton.waitFor({ timeout: 5000 }).catch(() => {});
  check("Paste takes the code from a whole invite", (await box.inputValue()) === invite, await box.inputValue());
  await joinButton.click();
  await p.waitForURL(/\/groups\//, { timeout: 10000 }).catch(() => {});
  check("and joins", /\/groups\//.test(p.url()), p.url());
  await other.close();
}
await page.keyboard.press("Escape");
await page.waitForTimeout(500);

// Signing up asks for a way back in, Face ID or the key, with no way past it
// (SIGN-IN-PLAN decision 1). Joining from an invite still allows "Not now",
// below.
console.log("\nProtecting a new account");
{
  /**
   * A phone at setup's "Protect your account". `faceId`: none, "saved" (to an
   * Apple or Google account) or "this phone" (iCloud Keychain off).
   */
  const signUp = async (name, faceId) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    if (!faceId) {
      await ctx.addInitScript(() => {
        PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = async () => false;
      });
    }
    const p = await ctx.newPage();
    p.on("pageerror", (error) => errors.push(error.message));
    if (faceId) {
      const cdp = await ctx.newCDPSession(p);
      await cdp.send("WebAuthn.enable");
      const saved = faceId === "saved";
      await cdp.send("WebAuthn.addVirtualAuthenticator", {
        options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, defaultBackupEligibility: saved, defaultBackupState: saved },
      });
    }
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Get started" }).click();
    await p.getByLabel("Your name").fill(name);
    await p.getByRole("button", { name: "Continue" }).click();
    await p.getByRole("heading", { name: "Protect your account" }).waitFor({ timeout: 15000 });
    return { ctx, p };
  };
  const homeSays = async (p) => {
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.waitForTimeout(1500);
    return p.locator("body").innerText();
  };

  // No Face ID or fingerprint on this phone: the key is the one way.
  {
    const { ctx, p } = await signUp("Kim Key");
    check("sign-up asks how to protect the account", await p.getByRole("heading", { name: "Protect your account" }).isVisible());
    check("there's no Not now", (await p.getByRole("button", { name: "Not now" }).count()) === 0);
    const words = await p.locator("body").innerText();
    check("without Face ID, it only talks about the key", /To get back in on a new phone, save a recovery key\./.test(words) && !/face or fingerprint/.test(words), words.slice(0, 200).replace(/\n/g, " | "));
    check("and the key button isn't \"instead\" of anything", (await p.getByRole("button", { name: "Save a recovery key", exact: true }).count()) === 1);
    await p.getByRole("button", { name: "Save a recovery key", exact: true }).click();
    await p.getByRole("heading", { name: "Save your recovery key" }).waitFor({ timeout: 5000 }).catch(() => {});
    check("the key screen comes next", await p.getByRole("heading", { name: "Save your recovery key" }).isVisible());
    check("with no way past it but saving", (await p.getByRole("button", { name: "Start using Divvy" }).isDisabled()) && (await p.getByRole("button", { name: "Not now" }).count()) === 0);
    await p.locator("input[type=checkbox]").check();
    await p.getByRole("button", { name: "Start using Divvy" }).click();
    await p.waitForTimeout(1500);
    check("saving it gets you in", /Nothing owed yet|Get started/.test(await p.locator("body").innerText()));
    check("and the key isn't kept on the phone", (await p.evaluate(() => sessionStorage.getItem("divvy-recovery-key"))) === null);
    await ctx.close();
  }

  // Face ID, saved to an Apple or Google account: done in one tap.
  {
    const { ctx, p } = await signUp("Sol Saved", "saved");
    check("with Face ID, both ways are offered", (await p.getByRole("button", { name: "Use Face ID or fingerprint" }).isVisible()) && (await p.getByRole("button", { name: "Save a recovery key instead" }).isVisible()));
    check("and still no Not now", (await p.getByRole("button", { name: "Not now" }).count()) === 0);
    await p.getByRole("button", { name: "Use Face ID or fingerprint" }).click();
    await p.getByText("You can get back in with your face or fingerprint").first().waitFor({ timeout: 10000 }).catch(() => {});
    check("Face ID saved to the account says you can get back in", await p.getByText("You can get back in with your face or fingerprint").first().isVisible());
    const home = await homeSays(p);
    check("and Home doesn't ask for a backup", !/Back up your account/.test(home) && /Nothing owed yet|Get started/.test(home), home.slice(0, 160).replace(/\n/g, " | "));
    await ctx.close();
  }

  // Face ID only on this phone: said plainly, and the key asked for too.
  {
    const { ctx, p } = await signUp("Tam Thisphone", "this phone");
    await p.getByRole("button", { name: "Use Face ID or fingerprint" }).click();
    const tooHeading = p.getByRole("heading", { name: "Save a recovery key too" });
    await tooHeading.waitFor({ timeout: 10000 }).catch(() => {});
    check("Face ID only on this phone asks for the key too", await tooHeading.isVisible());
    check("and says why", /only works on this phone, because it wasn.t saved to your Apple or Google account/.test(await p.locator("body").innerText()));
    check("it takes the focus, for a screen reader", await p.evaluate(() => document.activeElement?.textContent === "Save a recovery key too"));
    check("with no Not now here either", (await p.getByRole("button", { name: "Not now" }).count()) === 0);
    const passkeys = await p.evaluate(async () => (await (await fetch("/api/identity/devices")).json()).passkeys);
    check("the passkey is kept, marked as only on this phone", passkeys.length === 1 && passkeys[0].backedUp === false);
    await p.getByRole("button", { name: "Save a recovery key", exact: true }).click();
    await p.getByRole("heading", { name: "Save your recovery key" }).waitFor({ timeout: 5000 }).catch(() => {});
    check("then the key screen", await p.getByRole("heading", { name: "Save your recovery key" }).isVisible());
    await p.locator("input[type=checkbox]").check();
    await p.getByRole("button", { name: "Start using Divvy" }).click();
    await p.waitForTimeout(1500);
    check("and saving it gets you in", /Nothing owed yet|Get started/.test(await p.locator("body").innerText()));
    await ctx.close();
  }
}

// Joining from an invite link is how most people arrive. Their account needs a
// way back in as much as anyone's: it used to get none, and no warning.
console.log("\nJoining from an invite link");
{
  const code = await page.evaluate(
    async (id) => (await (await fetch(`/api/groups/${id}`)).json()).group.inviteCode,
    seed.groupId,
  );
  const heading = (p, name) => p.getByRole("heading", { name });
  const fresh = await browser.newContext({ viewport: { width: 390, height: 844 } });
  // A stand-in share menu that notes what it was given: a computer's browser
  // may have none, or a real one that would open on the screen.
  await fresh.addInitScript(() => {
    window.__shared = [];
    navigator.canShare = (data) => Boolean(data?.files);
    navigator.share = async (data) => {
      if (window.__closeMenu) throw new DOMException("closed", "AbortError");
      const files = await Promise.all((data.files ?? []).map(async (f) => ({ name: f.name, type: f.type, text: await f.text() })));
      window.__shared.push({ files, text: data.text ?? null });
    };
  });
  const p = await fresh.newPage();
  p.on("pageerror", (error) => errors.push(error.message));
  await p.goto(`${BASE}/join/${code}`, { waitUntil: "networkidle" });
  await p.getByRole("button", { name: /new to Divvy/ }).click();
  await p.getByPlaceholder("Priya").fill("Noor Invite");
  await p.getByRole("button", { name: /^Join / }).click();
  await heading(p, "Protect your account").waitFor({ timeout: 15000 }).catch(() => {});
  check("you're asked how to get back in", await heading(p, "Protect your account").isVisible());
  check("in the group you joined", /\/groups\//.test(p.url()), p.url());
  await p.getByRole("button", { name: "Save a recovery key" }).click();
  await heading(p, "Save your recovery key").waitFor({ timeout: 5000 }).catch(() => {});
  check("the key is there to save", await heading(p, "Save your recovery key").isVisible());

  // RULES G3: one tap into the phone's share menu, with the same file "Save as
  // file" makes, and the other two ways still there.
  const keyOnScreen = /dvy_[A-Za-z0-9_-]{43}/.exec(await p.locator("body").innerText())?.[0];
  await p.getByRole("button", { name: "Save to Notes or Files" }).click();
  await p.getByRole("button", { name: "Saved", exact: true }).waitFor({ timeout: 5000 }).catch(() => {});
  const shared = await p.evaluate(() => window.__shared);
  check(
    "Save to Notes or Files shares the key as a file",
    shared.length === 1 && shared[0].files[0]?.name === "divvy-recovery-key.txt" && Boolean(keyOnScreen) && shared[0].files[0].text.includes(keyOnScreen),
    JSON.stringify(shared).slice(0, 160),
  );
  check("and says it's saved", await p.getByRole("button", { name: "Saved", exact: true }).isVisible());
  check(
    "Copy key and Save as file are still there",
    (await p.getByRole("button", { name: "Copy key" }).isVisible()) && (await p.getByRole("button", { name: "Save as file" }).isVisible()),
  );
  await p.evaluate(() => { window.__closeMenu = true; });
  await p.getByRole("button", { name: "Save to Notes or Files" }).waitFor({ timeout: 5000 });
  const downloads = [];
  p.on("download", (download) => downloads.push(download));
  await p.getByRole("button", { name: "Save to Notes or Files" }).click();
  await p.waitForTimeout(800);
  check(
    "closing the menu does nothing else",
    downloads.length === 0 && (await p.evaluate(() => window.__shared.length)) === 1 && (await p.getByRole("button", { name: "Save to Notes or Files" }).isVisible()),
  );
  await p.reload({ waitUntil: "networkidle" });
  await heading(p, "Save your recovery key").waitFor({ timeout: 8000 }).catch(() => {});
  check("a reload comes back to the key", await heading(p, "Save your recovery key").isVisible());
  await p.locator("input[type=checkbox]").check();
  await p.getByRole("button", { name: "Start using Divvy" }).click();
  await p.getByRole("tab", { name: "Expenses" }).waitFor({ timeout: 8000 }).catch(() => {});
  check("saving it lands in the group", /\/groups\//.test(p.url()) && (await p.getByRole("tab", { name: "Expenses" }).isVisible()), p.url());
  await fresh.close();

  const later = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const q = await later.newPage();
  q.on("pageerror", (error) => errors.push(error.message));
  await q.goto(`${BASE}/join/${code}`, { waitUntil: "networkidle" });
  await q.getByRole("button", { name: /new to Divvy/ }).click();
  await q.getByPlaceholder("Priya").fill("Leo Invite");
  await q.getByRole("button", { name: /^Join / }).click();
  await q.getByRole("button", { name: "Not now" }).click({ timeout: 15000 });
  await q.waitForTimeout(2000);
  const group = await q.locator("body").innerText();
  check("Not now shows the group", /Expenses/.test(group) && !/Protect your account/.test(group), group.slice(0, 100).replace(/\n/g, " "));
  await q.goto(BASE, { waitUntil: "networkidle" });
  await q.waitForTimeout(1500);
  check("and Home asks you to back up later", /Back up your account/.test(await q.locator("body").innerText()));
  check("the unseen key isn't kept", (await q.evaluate(() => sessionStorage.getItem("divvy-recovery-key"))) === null);
  await later.close();

  // Making a passkey on the screen after joining, and using it from an invite
  // to sign back in. Chromium's pretend fingerprint reader stands in for a phone.
  const withReader = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const r = await withReader.newPage();
  r.on("pageerror", (error) => errors.push(error.message));
  const cdp = await withReader.newCDPSession(r);
  await cdp.send("WebAuthn.enable");
  // Not backed up to an account, to begin with: like a phone with iCloud
  // Keychain turned off.
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  const passkeysNow = () => r.evaluate(async () => (await (await fetch("/api/identity/devices")).json()).passkeys);
  const devicesSheetText = async () => {
    await r.goto(`${BASE}/account`, { waitUntil: "networkidle" });
    await r.getByRole("button", { name: /Your devices/ }).click();
    await r.getByText("Passkeys", { exact: true }).waitFor({ timeout: 10000 }).catch(() => {});
    return r.getByRole("dialog").innerText().catch(() => "");
  };
  await r.goto(`${BASE}/join/${code}`, { waitUntil: "networkidle" });
  await r.getByRole("button", { name: /new to Divvy/ }).click();
  await r.getByPlaceholder("Priya").fill("Pia Passkey");
  await r.getByRole("button", { name: /^Join / }).click();
  await r.getByRole("button", { name: "Use Face ID or fingerprint" }).click({ timeout: 15000 });
  await r.getByRole("heading", { name: "Save a recovery key too" }).waitFor({ timeout: 10000 }).catch(() => {});
  check("only on this phone, joining asks for the key too", await r.getByRole("heading", { name: "Save a recovery key too" }).isVisible());
  // Reloaded there, setup comes back a step earlier. Face ID again picks up
  // where it was, rather than failing on the passkey the phone already holds.
  await r.reload({ waitUntil: "networkidle" });
  await r.getByRole("button", { name: "Use Face ID or fingerprint" }).click({ timeout: 15000 });
  await r.getByRole("heading", { name: "Save a recovery key too" }).waitFor({ timeout: 10000 }).catch(() => {});
  check(
    "reloaded, Face ID again goes back there, with no error",
    (await r.getByRole("heading", { name: "Save a recovery key too" }).isVisible()) && (await r.getByText("That didn’t work").count()) === 0,
  );
  check("and still one passkey, not two", (await passkeysNow()).length === 1);
  await r.getByRole("button", { name: "Not now" }).click();
  await r.getByRole("tab", { name: "Expenses" }).waitFor({ timeout: 10000 }).catch(() => {});
  check("a passkey can be made straight after joining, and Not now still allowed", await r.getByRole("tab", { name: "Expenses" }).isVisible());
  const made = await passkeysNow();
  check("the phone's answer is kept: this passkey isn't backed up", made.length === 1 && made[0].backedUp === false);
  const pia = await r.evaluate(async () => (await (await fetch("/api/identity")).json()).me.id);
  await r.goto(BASE, { waitUntil: "networkidle" });
  await r.waitForTimeout(1200);
  // A passkey only on this phone goes with it, so it isn't a way back yet.
  check("and Home still asks for a backup, since it's only on this phone", /Back up your account/.test(await r.locator("body").innerText()));

  await withReader.clearCookies();
  await r.goto(`${BASE}/join/${code}`, { waitUntil: "networkidle" });
  await r.getByRole("button", { name: "I already use Divvy" }).click();
  await r.getByRole("button", { name: "Sign in with Face ID or fingerprint" }).click();
  await r.getByText("Joining as").waitFor({ timeout: 10000 }).catch(() => {});
  check("a passkey signs back in from an invite", /Joining as\s+Pia Passkey/.test(await r.locator("body").innerText()));
  check("as the same person", (await r.evaluate(async () => (await (await fetch("/api/identity")).json()).me.id)) === pia);

  const notBackedUp = await devicesSheetText();
  check("Your devices says it's only on this device", /Only on this device/.test(notBackedUp));
  check("and warns a new phone won't have it", /won.t have it/.test(notBackedUp));

  // iCloud Keychain turned on later. "Check if it's backed up" asks the phone
  // without signing in, and Your devices then says so.
  check("Your devices offers to check it", /Check if it.s backed up/.test(notBackedUp));
  const { credentials } = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
  const backup = (state) =>
    cdp.send("WebAuthn.setCredentialProperties", {
      authenticatorId,
      credentialId: credentials[0].credentialId,
      backupEligibility: true,
      backupState: state,
    });
  await backup(true);
  await r.getByRole("button", { name: /Check if it.s backed up/ }).click();
  await r.getByText(/it.s backed up, so it will work on a new phone/).waitFor({ timeout: 10000 }).catch(() => {});
  check("checking says it's backed up now, in the sheet", await r.getByText(/it.s backed up, so it will work on a new phone/).isVisible());
  const checked = await passkeysNow();
  check("and keeps the answer", checked.length === 1 && checked[0].backedUp === true);
  const backedUp = await devicesSheetText();
  check("Your devices says Backed up, without the warning or the button", /Backed up/.test(backedUp) && !/won.t have it/.test(backedUp) && !/Check if it.s backed up/.test(backedUp));
  check("checking signed nothing new in", (await r.evaluate(async () => (await (await fetch("/api/identity/devices")).json()).sessions.length)) === 2);
  await r.goto(BASE, { waitUntil: "networkidle" });
  await r.waitForTimeout(1200);
  check("and Home stops asking for a backup", !/Back up your account/.test(await r.locator("body").innerText()));

  // Turned off again: the next sign-in brings that news too.
  await backup(false);
  await withReader.clearCookies();
  await r.goto(`${BASE}/join/${code}`, { waitUntil: "networkidle" });
  await r.getByRole("button", { name: "I already use Divvy" }).click();
  await r.getByRole("button", { name: "Sign in with Face ID or fingerprint" }).click();
  await r.getByText("Joining as").waitFor({ timeout: 10000 }).catch(() => {});
  const afterSignIn = await passkeysNow();
  check("a sign-in updates it when it stops being backed up", afterSignIn.length === 1 && afterSignIn[0].backedUp === false);
  await r.goto(BASE, { waitUntil: "networkidle" });
  await r.waitForTimeout(1200);
  check("and Home asks for a backup again", /Back up your account/.test(await r.locator("body").innerText()));
  await withReader.close();
}

// Someone with Divvy on their home screen taps a link: it opens in the browser,
// signed out. Asking only for a name made them a second account.
console.log("\nAn invite, for someone who already has Divvy");
{
  const code = await page.evaluate(
    async (id) => (await (await fetch(`/api/groups/${id}`)).json()).group.inviteCode,
    seed.groupId,
  );
  const own = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const home = await own.newPage();
  await home.goto(BASE, { waitUntil: "networkidle" });
  const account = await home.evaluate(async () => {
    const response = await fetch("/api/identity", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ displayName: "Sana Existing", defaultCurrency: "EUR" }) });
    return response.json();
  });

  // A phone with Face ID or a fingerprint, the same here and on CI, so
  // signing in on the page always offers it first (RULES G6, situations.mjs).
  const hasFaceId = () => {
    PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = async () => true;
  };
  const browserTab = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await browserTab.addInitScript(hasFaceId);
  await browserTab.grantPermissions(["clipboard-read", "clipboard-write"]);
  const b = await browserTab.newPage();
  b.on("pageerror", (error) => errors.push(error.message));
  await b.goto(`${BASE}/join/${code}`, { waitUntil: "networkidle" });
  const first = await b.locator("body").innerText();
  check("the page asks before asking for a name", /I already use Divvy/.test(first) && (await b.getByPlaceholder("Priya").count()) === 0);
  await b.getByRole("button", { name: "I already use Divvy" }).click();
  check("the code is there to read", (await b.locator("body").innerText()).includes(code));
  await b.getByRole("button", { name: "Copy code" }).click();
  await b.getByRole("button", { name: "Copied" }).waitFor({ timeout: 3000 }).catch(() => {});
  check("Copy code copies just the code", (await b.evaluate(() => navigator.clipboard.readText())) === code);

  // The code it copied works in the app that person is signed in to.
  await home.goto(BASE, { waitUntil: "networkidle" });
  await home.getByRole("button", { name: "Join with a code" }).click({ timeout: 8000 });
  await home.getByPlaceholder("mango-tiger-42").fill(code);
  await home.getByRole("button", { name: /^Join (?!with a code)/ }).click({ timeout: 8000 });
  await home.waitForURL(/\/groups\//, { timeout: 10000 }).catch(() => {});
  check("and joins from the app, as their own account", /\/groups\//.test(home.url()), home.url());
  await own.close();

  const before = await page.evaluate(async (id) => (await (await fetch(`/api/groups/${id}`)).json()).group.members.length, seed.groupId);
  await b.getByRole("button", { name: "Sign in with a recovery key" }).click();
  await b.getByRole("textbox").fill("dvy_this_is_not_a_real_key");
  await b.getByRole("button", { name: "Sign in", exact: true }).click();
  await b.waitForTimeout(800);
  check("a wrong key stays here, signed out", (await b.getByRole("textbox").count()) === 1);
  // The saved file, picked rather than pasted (RULES G4). Pasting is in
  // situations.mjs, from WhatsApp's browser.
  const [keyChooser] = await Promise.all([
    b.waitForEvent("filechooser", { timeout: 5000 }),
    b.getByRole("button", { name: "Choose the file you saved" }).click(),
  ]);
  await keyChooser.setFiles({ name: "divvy-recovery-key.txt", mimeType: "text/plain", buffer: Buffer.from(`Divvy recovery key\n\n${account.recoveryKey}\n\nKeep it private.\n`) });
  await b.waitForFunction((k) => document.querySelector("textarea")?.value === k, account.recoveryKey, { timeout: 5000 }).catch(() => {});
  check("choosing the saved file fills in the key", (await b.getByLabel(/Paste your recovery key/).inputValue()) === account.recoveryKey);
  await b.getByRole("button", { name: "Sign in", exact: true }).click();
  await b.getByRole("heading", { name: "Skip the key next time" }).waitFor({ timeout: 10000 }).catch(() => {});
  check("signed in with the key, Face ID is offered first", await b.getByRole("heading", { name: "Skip the key next time" }).isVisible());
  await b.getByRole("button", { name: "Not now" }).click();
  await b.getByText("Joining as").waitFor({ timeout: 10000 }).catch(() => {});
  check("the right key signs in on the page", /Joining as\s+Sana Existing/.test(await b.locator("body").innerText()));
  check("Join has the focus, one tap away", await b.getByRole("button", { name: /^Join / }).evaluate((el) => el === document.activeElement));
  await b.getByRole("button", { name: /^Join / }).click();
  await b.waitForURL(/\/groups\//, { timeout: 10000 }).catch(() => {});
  check("and lands in the group", /\/groups\//.test(b.url()), b.url());
  const who = await b.evaluate(async () => (await (await fetch("/api/identity")).json()).me);
  check("as the same account, not a second one", who.id === account.me.id, who.id);
  const after = await page.evaluate(async (id) => (await (await fetch(`/api/groups/${id}`)).json()).group.members.length, seed.groupId);
  check("already a member, so nobody was added twice", after === before, `${before} then ${after}`);
  await browserTab.close();

  // Between the browser and the home-screen app on one phone: a camera can't
  // help, so the code is copied across.
  const signedInThere = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await signedInThere.grantPermissions(["clipboard-read", "clipboard-write"]);
  const there = await signedInThere.newPage();
  there.on("pageerror", (error) => errors.push(error.message));
  await there.goto(BASE, { waitUntil: "networkidle" });
  const coder = await there.evaluate(async () => (await (await fetch("/api/identity", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ displayName: "Cody Code", defaultCurrency: "EUR" }) })).json()).me.id);
  const makeCode = async () => {
    await there.goto(`${BASE}/account`, { waitUntil: "networkidle" });
    await there.getByRole("button", { name: /Your devices/ }).click({ timeout: 8000 });
    await there.getByRole("button", { name: "Add another device" }).click({ timeout: 8000 });
    await there.getByRole("button", { name: "Copy sign-in code" }).click({ timeout: 8000 });
    await there.getByRole("button", { name: "Copied" }).waitFor({ timeout: 3000 }).catch(() => {});
    return there.evaluate(() => navigator.clipboard.readText());
  };
  const firstCode = await makeCode();
  check("a sign-in code is short, in two parts", /^[2-9a-kmnp-z]{4}-[2-9a-kmnp-z]{4}$/.test(firstCode), firstCode);

  const homeApp = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await homeApp.addInitScript(() => Object.defineProperty(navigator, "standalone", { get: () => true }));
  const app = await homeApp.newPage();
  app.on("pageerror", (error) => errors.push(error.message));
  await app.goto(BASE, { waitUntil: "networkidle" });
  await app.getByRole("button", { name: "Sign in with a code" }).click({ timeout: 8000 });
  await app.getByPlaceholder("k7fq-m2xp").fill("aaaa-aaaa");
  await app.getByRole("button", { name: "Sign in", exact: true }).click();
  await app.getByText("That code didn").first().waitFor({ timeout: 5000 }).catch(() => {});
  check("a wrong code says so, and stays signed out", (await app.getByText("That code didn").count()) > 0 && (await app.getByPlaceholder("k7fq-m2xp").count()) === 1);
  await app.getByPlaceholder("k7fq-m2xp").fill(firstCode.toUpperCase());
  await app.getByRole("button", { name: "Sign in", exact: true }).click();
  await app.getByPlaceholder("k7fq-m2xp").waitFor({ state: "detached", timeout: 10000 }).catch(() => {});
  check("the home-screen app signs in with it, as the same person", (await app.evaluate(async () => (await (await fetch("/api/identity")).json()).me?.id)) === coder);
  await homeApp.close();

  const again = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await again.addInitScript(hasFaceId);
  const a = await again.newPage();
  a.on("pageerror", (error) => errors.push(error.message));
  await a.goto(`${BASE}/join/${code}`, { waitUntil: "networkidle" });
  await a.getByRole("button", { name: "I already use Divvy" }).click();
  await a.getByRole("button", { name: "Sign in with a code" }).click();
  await a.getByPlaceholder("k7fq-m2xp").fill(firstCode);
  await a.getByRole("button", { name: "Sign in", exact: true }).click();
  await a.getByText("already been used").first().waitFor({ timeout: 5000 }).catch(() => {});
  check("the same code doesn't work twice", (await a.getByText("already been used").count()) > 0);
  await a.getByPlaceholder("k7fq-m2xp").fill(await makeCode());
  await a.getByRole("button", { name: "Sign in", exact: true }).click();
  await a.getByRole("heading", { name: "Skip the code next time" }).waitFor({ timeout: 10000 }).catch(() => {});
  check("signed in with a code, Face ID is offered first", await a.getByRole("heading", { name: "Skip the code next time" }).isVisible());
  await a.getByRole("button", { name: "Not now" }).click();
  await a.getByText("Joining as").waitFor({ timeout: 10000 }).catch(() => {});
  check("a new one signs in on an invite, ready to join", /Joining as\s+Cody Code/.test(await a.locator("body").innerText()));
  await again.close();
  await signedInThere.close();

  // Two accounts become one, from the You tab. The money side of this is tested
  // much harder in scripts/audit-combine.ts.
  {
    const keepCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const otherCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await otherCtx.grantPermissions(["clipboard-read", "clipboard-write"]);
    const keep = await keepCtx.newPage();
    const old = await otherCtx.newPage();
    keep.on("pageerror", (error) => errors.push(error.message));
    old.on("pageerror", (error) => errors.push(error.message));
    const sign = (p, displayName) => p.evaluate(async (name) => (await (await fetch("/api/identity", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ displayName: name, defaultCurrency: "EUR" }) })).json()).me.id, displayName);
    await keep.goto(BASE, { waitUntil: "networkidle" });
    await old.goto(BASE, { waitUntil: "networkidle" });
    const keepId = await sign(keep, "Sana New");
    await sign(old, "Sana Old");
    await old.evaluate((invite) => fetch(`/api/invite/${invite}/join`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }), code);

    await old.goto(`${BASE}/account`, { waitUntil: "networkidle" });
    await old.getByRole("button", { name: /Your devices/ }).click({ timeout: 8000 });
    await old.getByRole("button", { name: "Add another device" }).click({ timeout: 8000 });
    await old.getByRole("button", { name: "Copy sign-in code" }).click({ timeout: 8000 });
    await old.getByRole("button", { name: "Copied" }).waitFor({ timeout: 3000 }).catch(() => {});
    const proof = await old.evaluate(() => navigator.clipboard.readText());

    await keep.goto(`${BASE}/account`, { waitUntil: "networkidle" });
    await keep.getByRole("button", { name: /Combine two accounts/ }).click({ timeout: 8000 });
    await keep.getByPlaceholder("k7fq-m2xp").fill(proof);
    await keep.getByRole("button", { name: "Continue" }).click();
    await keep.getByText("This can").waitFor({ timeout: 8000 }).catch(() => {});
    const asked = await keep.locator("body").innerText();
    check("combining says what will happen before doing it", /Move\s+Sana Old\s+into\s+Sana New/.test(asked) && /1 group and 0 expenses/.test(asked) && /can.t undo this/.test(asked), asked.slice(-400));
    check("and nothing has happened yet", (await old.evaluate(async () => (await (await fetch("/api/identity")).json()).me?.displayName)) === "Sana Old");
    await keep.getByRole("button", { name: "Combine accounts" }).click();
    await keep.getByText("This can").waitFor({ state: "detached", timeout: 10000 }).catch(() => {});
    check("the old device stays signed in, as the account that stayed", (await old.evaluate(async () => (await (await fetch("/api/identity")).json()).me?.id)) === keepId);
    const groups = await keep.evaluate(async () => (await (await fetch("/api/dashboard")).json()).groups.length);
    check("and the group came across", groups === 1, String(groups));
    await keepCtx.close();
    await otherCtx.close();
  }

  // The other account's saved key file works as well as a code (RULES G4).
  {
    const keepCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const otherCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const keep = await keepCtx.newPage();
    const old = await otherCtx.newPage();
    keep.on("pageerror", (error) => errors.push(error.message));
    const make = (p, displayName) => p.evaluate(async (name) => (await (await fetch("/api/identity", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ displayName: name, defaultCurrency: "EUR" }) })).json()), displayName);
    await keep.goto(BASE, { waitUntil: "networkidle" });
    await old.goto(BASE, { waitUntil: "networkidle" });
    const keepId = (await make(keep, "Kai New")).me.id;
    const oldKey = (await make(old, "Kai Old")).recoveryKey;
    await old.evaluate((invite) => fetch(`/api/invite/${invite}/join`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }), code);
    await otherCtx.close();

    await keep.goto(`${BASE}/account`, { waitUntil: "networkidle" });
    await keep.getByRole("button", { name: /Combine two accounts/ }).click({ timeout: 8000 });
    const sheet = keep.getByRole("dialog", { name: "Combine two accounts" });
    const pickFile = async (file) => {
      const [chooser] = await Promise.all([
        keep.waitForEvent("filechooser", { timeout: 5000 }),
        sheet.getByRole("button", { name: "Choose the other account’s key file" }).click(),
      ]);
      await chooser.setFiles({ mimeType: "text/plain", ...file });
    };
    await pickFile({ name: "photo-notes.txt", buffer: Buffer.from("Kai's holiday list") });
    await sheet.getByText(/no Divvy recovery key in that file/).waitFor({ timeout: 5000 }).catch(() => {});
    check("in Combine two accounts, a file with no key in it says so", await sheet.getByText(/no Divvy recovery key in that file/).isVisible());
    await pickFile({ name: "divvy-recovery-key.txt", buffer: Buffer.from(`Divvy recovery key\n\n${oldKey}\n\nKeep it private.\n`) });
    await keep.waitForFunction((k) => document.querySelector('[role="dialog"] input:not([type="file"])')?.value === k, oldKey, { timeout: 5000 }).catch(() => {});
    check("choosing the other account's key file fills in its key", (await sheet.getByPlaceholder("k7fq-m2xp").inputValue()) === oldKey);
    check("and the message about the wrong file goes", (await sheet.getByText(/no Divvy recovery key in that file/).count()) === 0);
    await keep.getByRole("button", { name: "Continue" }).click();
    await keep.getByText("This can").waitFor({ timeout: 8000 }).catch(() => {});
    check("its key file shows what will move", /Move\s+Kai Old\s+into\s+Kai New/.test(await keep.locator("body").innerText()));
    await keep.getByRole("button", { name: "Combine accounts" }).click();
    await keep.getByText("This can").waitFor({ state: "detached", timeout: 10000 }).catch(() => {});
    check("and combines them, with the group", (await keep.evaluate(async () => (await (await fetch("/api/dashboard")).json()).groups.length)) === 1);

    // "Its recovery key and passkeys will open this account too."
    const laterCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const later = await laterCtx.newPage();
    await later.goto(BASE, { waitUntil: "networkidle" });
    const back = await later.evaluate(async (k) => (await (await fetch("/api/identity/restore", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ recoveryKey: k }) })).json()).me?.id, oldKey);
    check("and the old key now opens the account that stayed", back === keepId, String(back));
    await laterCtx.close();
    await keepCtx.close();
  }

  // Changing your mind, and nothing about a home-screen app to copy into.
  const change = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const c = await change.newPage();
  await c.goto(`${BASE}/join/${code}`, { waitUntil: "networkidle" });
  await c.getByRole("button", { name: "I already use Divvy" }).click();
  await c.getByRole("button", { name: /new to Divvy/ }).click();
  check("you can change your mind", await c.getByPlaceholder("Priya").isVisible());
  await c.getByRole("button", { name: "I already use Divvy" }).click();
  check("either way", await c.getByRole("button", { name: "Copy code" }).isVisible());
  await change.close();

  const installed = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await installed.addInitScript(() => Object.defineProperty(navigator, "standalone", { get: () => true }));
  const i = await installed.newPage();
  await i.goto(`${BASE}/join/${code}`, { waitUntil: "networkidle" });
  await i.getByRole("button", { name: "I already use Divvy" }).click();
  check("in the home-screen app, it doesn't send you to the app", (await i.getByRole("button", { name: "Copy code" }).count()) === 0 && (await i.getByRole("button", { name: "Sign in with a recovery key" }).isVisible()));
  await installed.close();
}

// --- Closing "Who paid?" and "How does it split?" without Done ----------------
// ×, Escape and a swipe used to throw the changes away without a word, so the
// expense was saved with the old split. Now what adds up is kept, and what
// doesn't is asked about.
console.log("\nClosing the payer and split panels without Done");
{
  const trip = await page.evaluate(async () => {
    const response = await fetch("/api/groups", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Trip", currency: "EUR", placeholderNames: ["Sam", "Leo", "Ana"] }),
    });
    return (await response.json()).group.id;
  });
  await page.goto(`${BASE}/groups/${trip}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Add an expense" }).first().click();
  await page.waitForTimeout(900);
  await page.getByPlaceholder("What was it for?").fill("Dinner");
  await page.getByLabel("Amount").first().fill("120");
  const splitLine = () => page.getByRole("button", { name: /^Split / }).first();
  const payerLine = () => page.getByRole("button", { name: /^Paid by / }).first();
  const open = () => page.locator('[role="dialog"]').count();
  const shot = async (name) => {
    if (!process.env.SHOTS) return;
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${process.env.SHOTS}/close-${name}.png` });
  };
  // A swipe down from the panel's title bar, as a finger would.
  const swipeDown = async () => {
    const box = await sheet().boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + 40;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) await page.mouse.move(x, y + i * 25);
    await page.mouse.up();
  };

  // The expense itself: a swipe asks "Discard this expense?" and the panel
  // settles back behind the question. It used to stay stuck halfway down.
  const composerTop = (await sheet().boundingBox()).y;
  await swipeDown();
  await page.waitForTimeout(1200);
  check("a swipe on a typed expense asks first", /Discard this expense/.test(await sheet().innerText()));
  await shot("0-expense-asks");
  await sheet().getByRole("button", { name: "Keep editing" }).click();
  await page.waitForTimeout(900);
  const composerAfter = (await sheet().boundingBox()).y;
  check("and Keep editing finds the expense where it was, not stuck halfway", Math.abs(composerAfter - composerTop) < 4, `top ${composerTop} then ${composerAfter}`);

  // A change that adds up is kept by ×.
  await splitLine().click();
  await page.waitForTimeout(800);
  await sheet().getByRole("button", { name: /^Ana/ }).click();
  await sheet().getByRole("button", { name: "Close" }).click();
  await page.waitForTimeout(800);
  check("× keeps a split change that adds up", /Equally, 3 of 4 people/.test(await splitLine().innerText()), await splitLine().innerText());

  // Looking at another tab and closing changes nothing.
  await splitLine().click();
  await page.waitForTimeout(800);
  await sheet().getByRole("button", { name: "Shares" }).click();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(800);
  check("looking at another tab and closing changes nothing", /Equally, 3 of 4 people/.test(await splitLine().innerText()), await splitLine().innerText());

  // A change that doesn't add up is asked about, and "Keep editing" keeps it.
  await splitLine().click();
  await page.waitForTimeout(800);
  await sheet().getByRole("button", { name: "Exactly" }).click();
  await sheet().getByLabel("Share for you").fill("50");
  await page.waitForTimeout(300);
  const splitTop = (await sheet().boundingBox()).y;
  await swipeDown();
  await page.waitForTimeout(900);
  const asked = await sheet().innerText();
  check("a swipe on a split that doesn't add up asks first", /doesn.t add up yet/.test(asked) && /€10\.00/.test(asked), asked.slice(0, 160).replace(/\n/g, " | "));
  await shot("1-split-asks");
  check("and the split panel settles back behind the question", (await open()) === 3, `${await open()} panels open`);
  await sheet().getByRole("button", { name: "Keep editing" }).click();
  await page.waitForTimeout(900);
  const settled = (await sheet().boundingBox()).y;
  check("Keep editing returns to the panel where it was", Math.abs(settled - splitTop) < 4, `top ${splitTop} then ${settled}`);
  check("with the €50 still typed", (await sheet().getByLabel("Share for you").inputValue()).startsWith("50"));
  await sheet().getByRole("button", { name: "Close" }).click();
  await page.waitForTimeout(800);
  await sheet().getByRole("button", { name: "Discard changes" }).click();
  await page.waitForTimeout(900);
  check("Discard changes goes back to the split as it was", /Equally, 3 of 4 people/.test(await splitLine().innerText()) && (await open()) === 1, await splitLine().innerText());

  // A switch of type that changes the money is kept, with nothing typed.
  await splitLine().click();
  await page.waitForTimeout(800);
  await sheet().getByRole("button", { name: "Shares" }).click();
  await sheet().getByRole("button", { name: /^One more share/ }).first().click();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(800);
  check("Escape keeps a change of shares", /By shares/.test(await splitLine().innerText()), await splitLine().innerText());
  const preview = await sheet().innerText();
  check("and the preview shows it (€60, €30, €30)", /€60\.00/.test(preview) && /€30\.00/.test(preview), preview.slice(0, 200).replace(/\n/g, " | "));

  // Each tab keeps what was typed on it while the panel is open.
  await splitLine().click();
  await page.waitForTimeout(800);
  await sheet().getByRole("button", { name: "Exactly" }).click();
  await sheet().getByLabel("Share for you").fill("50");
  await sheet().getByRole("button", { name: "Shares" }).click();
  await sheet().getByRole("button", { name: "Exactly" }).click();
  await page.waitForTimeout(300);
  const backToExact = [await sheet().getByLabel("Share for you").inputValue(), await sheet().getByLabel("Share for Sam").inputValue()];
  check("going to another tab and back keeps the €50 typed", backToExact[0].startsWith("50") && backToExact[1].startsWith("30"), backToExact.join(" / "));
  await shot("4-tab-remembers");
  await sheet().getByRole("button", { name: "Percent" }).click();
  await sheet().getByLabel("Percent for you").fill("45");
  await sheet().getByRole("button", { name: "Exactly" }).click();
  await sheet().getByRole("button", { name: "Percent" }).click();
  await page.waitForTimeout(300);
  check("and the same for a percent", (await sheet().getByLabel("Percent for you").inputValue()).startsWith("45"));
  await sheet().getByRole("button", { name: "Close" }).click();
  await page.waitForTimeout(800);
  await sheet().getByRole("button", { name: "Discard changes" }).click();
  await page.waitForTimeout(800);
  check("which is still thrown away by Discard changes", /By shares/.test(await splitLine().innerText()), await splitLine().innerText());

  // Who paid: two payers that add up are kept; ones that don't are asked about.
  await payerLine().click();
  await page.waitForTimeout(800);
  await sheet().getByRole("button", { name: "More than one person paid" }).click();
  await sheet().getByRole("button", { name: /^Sam/ }).click();
  await page.waitForTimeout(300);
  await sheet().getByLabel("Paid by you").fill("80");
  await page.waitForTimeout(300);
  check("the last payer gets what's left", (await sheet().getByLabel("Paid by Sam").inputValue()) === "40.00", await sheet().getByLabel("Paid by Sam").inputValue());
  await sheet().getByLabel("Paid by Sam").fill("60");
  await page.waitForTimeout(300);
  await sheet().getByRole("button", { name: "Close" }).click();
  await page.waitForTimeout(900);
  const payerAsk = await sheet().innerText();
  check("× on payers that don't add up asks first", /doesn.t add up yet/.test(payerAsk) && /€20\.00 too much/.test(payerAsk), payerAsk.slice(0, 160).replace(/\n/g, " | "));
  await shot("2-payers-ask");
  await sheet().getByRole("button", { name: "Keep editing" }).click();
  await page.waitForTimeout(700);
  await sheet().getByLabel("Paid by Sam").fill("40");
  await page.waitForTimeout(300);
  await sheet().getByRole("button", { name: "Close" }).click();
  await page.waitForTimeout(900);
  check("× keeps two payers that add up", /You €80.00, Sam €40.00/.test((await payerLine().innerText()).replace(/[\u2068\u2069]/g, "")) && (await open()) === 1, await payerLine().innerText());
  await shot("3-kept");

  // Saved as shown.
  await page.getByRole("button", { name: "Add expense" }).last().click();
  await page.waitForTimeout(2000);
  const saved = await page.evaluate(async (id) => {
    const ledger = await (await fetch(`/api/groups/${id}/expenses`)).json();
    const expense = (ledger.items ?? []).find((item) => item.expense?.description === "Dinner")?.expense;
    // Ana, left out, is listed with nothing to pay.
    const shares = expense?.splits.map((s) => String(s.amount)).filter((amount) => amount !== "0").sort();
    return expense ? { mode: expense.splitMode, payers: expense.payers.length, shares } : null;
  }, trip);
  check(
    "the expense is saved with what was kept",
    saved?.mode === "SHARES" && saved.payers === 2 && JSON.stringify(saved.shares) === JSON.stringify(["3000", "3000", "6000"]),
    JSON.stringify(saved),
  );
}

// --- Who paid and who owes, while adding --------------------------------------
// The box under the split said "Who owes what" over bare "+€90.00" figures,
// left out anyone who paid without a share, and sat under the keypad.
console.log("\nWho paid and who owes, while adding");
{
  const picnic = await page.evaluate(async () => {
    const response = await fetch("/api/groups", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Picnic", currency: "EUR", placeholderNames: ["Sam", "Leo", "Ana"] }),
    });
    return (await response.json()).group.id;
  });
  await page.goto(`${BASE}/groups/${picnic}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Add an expense" }).first().click();
  await page.waitForTimeout(900);
  const composer = () => page.locator('[role="dialog"]').first();
  const plain = async (locator) => (await locator.innerText()).replace(/[⁨⁩]/g, "").replace(/\s+/g, " ");
  await page.getByPlaceholder("What was it for?").fill("Picnic");
  await page.getByLabel("Amount").first().fill("120");
  await page.waitForTimeout(400);
  const composerText = await plain(composer());
  check(
    "with the keypad open, one line says the result",
    composerText.includes("You get back €90.00 · 3 people owe €30.00 each"),
    composerText.slice(0, 300),
  );

  await composer().getByRole("button", { name: "Done", exact: true }).first().click();
  await page.waitForTimeout(600);
  const box = composer().locator("div", { hasText: /^Who paid and who owes/ }).last();
  const boxText = await plain(box);
  check(
    "the box says what each person paid, their share, and what they get back or owe",
    /You get back €90\.00 paid €120\.00 · share €30\.00/.test(boxText) && /Sam owes €30\.00 share €30\.00/.test(boxText),
    boxText,
  );
  check("and the one-line summary is gone with the keypad", !(await plain(composer())).includes("3 people owe €30.00 each"));

  // Ana pays, but isn't part of it.
  await composer().getByRole("button", { name: /^Paid by/ }).click();
  await page.waitForTimeout(800);
  await sheet().getByRole("button", { name: /^Ana/ }).click();
  await page.waitForTimeout(800);
  await composer().getByRole("button", { name: /^Split/ }).click();
  await page.waitForTimeout(800);
  await sheet().getByRole("button", { name: /^Ana/ }).click();
  await sheet().getByRole("button", { name: "Done" }).click();
  await page.waitForTimeout(800);
  const paidOnly = await plain(box);
  check(
    "someone who paid without a share is listed, as the one owed",
    /Ana gets back €120\.00 paid €120\.00/.test(paidOnly) && /You owe €40\.00 share €40\.00/.test(paidOnly),
    paidOnly,
  );

  // The six ways to split, all on a phone's screen without scrolling. "By
  // item" used to sit off the right edge.
  console.log("\nThe six ways to split, all in view");
  await composer().getByRole("button", { name: /^Split/ }).click();
  await page.waitForTimeout(800);
  const viewport = page.viewportSize();
  const outOfView = [];
  for (const name of ["Equally", "Exactly", "Percent", "Shares", "Extras", "By item"]) {
    const box = await sheet().getByRole("button", { name, exact: true }).boundingBox();
    if (!box || box.x < 0 || box.x + box.width > viewport.width || box.y + box.height > viewport.height) outOfView.push(name);
  }
  check("all six are on screen at 390 wide", outOfView.length === 0, outOfView.join(", "));

  // Each share button says whose share it is.
  await sheet().getByRole("button", { name: "Shares", exact: true }).click();
  await page.waitForTimeout(400);
  check(
    "share buttons say whose share they change",
    (await sheet().getByRole("button", { name: "One more share for you" }).count()) === 1 &&
      (await sheet().getByRole("button", { name: "One fewer share for Sam" }).count()) === 1,
  );
  await page.keyboard.press("Escape");
  await page.waitForTimeout(600);

  // Who paid: the names first, the switch for more than one payer under
  // them, and, once it's on, an empty circle on each name not yet picked.
  console.log("\nWho paid, names first");
  await composer().getByRole("button", { name: /^Paid by/ }).click();
  await page.waitForTimeout(800);
  const nameBox = await sheet().getByRole("button", { name: "Sam", exact: true }).boundingBox();
  const switchBox = await sheet().getByRole("button", { name: "More than one person paid" }).boundingBox();
  check("the names come before the switch for more than one payer", Boolean(nameBox && switchBox && nameBox.y < switchBox.y));
  await sheet().getByRole("button", { name: "More than one person paid" }).click();
  await page.waitForTimeout(400);
  const circles = await sheet().locator("ul li button[aria-pressed]").evaluateAll((rows) =>
    rows.map((row) => {
      const circle = row.querySelector(":scope > span[aria-hidden].rounded-full");
      return { picked: row.getAttribute("aria-pressed") === "true", circle: Boolean(circle), ticked: Boolean(circle?.querySelector("svg")) };
    }),
  );
  check(
    "with more than one payer, each name has a circle, empty until picked",
    circles.length === 4 &&
      circles.every((row) => row.circle && row.ticked === row.picked) &&
      circles.filter((row) => !row.picked).length === 3,
    JSON.stringify(circles),
  );
  await page.keyboard.press("Escape");
  await page.waitForTimeout(600);
}

// --- Filling in the rest ----------------------------------------------------
// Every number used to be typed by hand, and Percent started at 99.9% with
// three people. Now the last person not typed gets what's left.
console.log("\nFilling in the rest");
{
  const rent = await page.evaluate(async () => {
    const response = await fetch("/api/groups", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Rent", currency: "EUR", placeholderNames: ["Sam", "Leo", "Ana"] }),
    });
    return (await response.json()).group.id;
  });
  await page.goto(`${BASE}/groups/${rent}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Add an expense" }).first().click();
  await page.waitForTimeout(900);
  await page.getByPlaceholder("What was it for?").fill("Rent");
  await page.getByLabel("Amount").first().fill("120");
  await page.locator('[role="dialog"]').first().getByRole("button", { name: /^Split/ }).click();
  await page.waitForTimeout(800);
  await sheet().getByRole("button", { name: /^Ana/ }).click();
  await sheet().getByRole("button", { name: "Percent", exact: true }).click();
  await page.waitForTimeout(300);
  const percentStart = await sheet().innerText();
  check("Percent with three people starts at 100%, not 99.9%", percentStart.includes("100% split between 3 people") && !/still to add/.test(percentStart), percentStart.slice(-160).replace(/\n/g, " | "));
  // A decimal typed key by key, as on a phone: the point used to vanish, so
  // "12.5" came out as 125%.
  await sheet().getByLabel("Percent for you").click();
  await page.keyboard.press("Control+A");
  await page.keyboard.type("12.5", { delay: 40 });
  check("a percent with a decimal can be typed key by key", (await sheet().getByLabel("Percent for you").inputValue()) === "12.5", await sheet().getByLabel("Percent for you").inputValue());
  await sheet().getByLabel("Percent for you").fill("50");
  await sheet().getByLabel("Percent for Sam").fill("30");
  await page.waitForTimeout(300);
  check("the last percent is what's left of 100", (await sheet().getByLabel("Percent for Leo").inputValue()) === "20", await sheet().getByLabel("Percent for Leo").inputValue());

  await sheet().getByRole("button", { name: "Exactly", exact: true }).click();
  await sheet().getByLabel("Share for you").fill("50");
  await sheet().getByLabel("Share for Sam").fill("20");
  await page.waitForTimeout(300);
  check("the last exact amount is what's left", (await sheet().getByLabel("Share for Leo").inputValue()) === "50.00", await sheet().getByLabel("Share for Leo").inputValue());
  await sheet().getByLabel("Share for Leo").fill("70");
  await page.waitForTimeout(300);
  const over = await sheet().innerText();
  check("too much says so, in the payer panel's words", /€20\.00 too much/.test(over), over.slice(-160).replace(/\n/g, " | "));
  await sheet().getByLabel("Share for Leo").fill("50");
  await sheet().getByRole("button", { name: /^Leo/ }).click();
  await page.waitForTimeout(300);
  const unticked = await sheet().innerText();
  check("unticking someone on Exactly stops them owing", /€50\.00 still to add/.test(unticked), unticked.slice(-160).replace(/\n/g, " | "));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(800);
  await sheet().getByRole("button", { name: "Discard changes" }).click();
  await page.waitForTimeout(800);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(800);
}

// --- The add-expense mock test, from the start --------------------------------
// The walk-through that found who paid and the split hard to set: a €120
// dinner for four on a phone. Each check is one of its findings, so none of
// them can quietly come back. The last part repeats it with Reduce Motion on.
console.log("\nThe add-expense mock test, from the start");
{
  const club = await page.evaluate(async () => {
    const response = await fetch("/api/groups", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Dinner club", currency: "EUR", placeholderNames: ["Sam", "Leo", "Ana"] }),
    });
    return (await response.json()).group.id;
  });
  await page.goto(`${BASE}/groups/${club}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Add an expense" }).first().click();
  await page.waitForTimeout(900);
  const composer = () => page.locator('[role="dialog"]').first();
  const plain = async (locator) => (await locator.innerText()).replace(/[⁨⁩]/g, "").replace(/\s+/g, " ");
  const payerRow = () => composer().getByRole("button", { name: /^Paid by/ });
  const splitRow = () => composer().getByRole("button", { name: /^Split/ });
  const rowName = async (row) => ((await row().getAttribute("aria-label")) ?? (await plain(row()))).trim();
  await page.getByPlaceholder("What was it for?").fill("Dinner");
  await page.getByLabel("Amount").first().fill("120");
  await page.waitForTimeout(400);

  // 1 and 2: the choices were a grey underlined caption, made without asking.
  const rows = [await payerRow().boundingBox(), await splitRow().boundingBox()];
  check(
    "1, 2. who paid and the split are two full-width rows, saying the defaults",
    rows.every((box) => box && box.height >= 44 && box.width >= 300) &&
      (await composer().getByRole("button", { name: "Paid by You", exact: true }).count()) === 1 &&
      (await composer().getByRole("button", { name: "Split Equally, 4 people", exact: true }).count()) === 1,
    JSON.stringify(rows),
  );
  // 4: the result was hidden while the keypad was open.
  check("4. with the keypad open, a line gives the result", (await plain(composer())).includes("You get back €90.00 · 3 people owe €30.00 each"));
  // 3: "+€90.00" under "Who owes what", with no words.
  await composer().getByRole("button", { name: "Done", exact: true }).first().click();
  await page.waitForTimeout(500);
  const box = await plain(composer());
  check(
    "3. the box says who paid and who owes, in the saved expense's words",
    box.includes("Who paid and who owes") && /You get back €90\.00 paid €120\.00 · share €30\.00/.test(box) && /Sam owes €30\.00 share €30\.00/.test(box),
    box.slice(-300),
  );

  // 5: × threw changes away.
  await splitRow().click();
  await page.waitForTimeout(800);
  await sheet().getByRole("button", { name: /^Ana/ }).click();
  await sheet().getByRole("button", { name: "Shares", exact: true }).click();
  await sheet().getByRole("button", { name: "One more share for you" }).click();
  await sheet().getByRole("button", { name: "Close" }).click();
  await page.waitForTimeout(800);
  check("5. × keeps Ana out and 2 shares for you", /By shares: You 2/.test(await rowName(splitRow)), await rowName(splitRow));

  // 6: switching type cleared what was typed. 10: the wording differed.
  await splitRow().click();
  await page.waitForTimeout(800);
  await sheet().getByRole("button", { name: "Exactly", exact: true }).click();
  await sheet().getByLabel("Share for you").fill("50");
  await sheet().getByRole("button", { name: "Shares", exact: true }).click();
  await sheet().getByRole("button", { name: "Exactly", exact: true }).click();
  await page.waitForTimeout(300);
  check("6. €50 typed on Exactly is still there after looking at Shares", (await sheet().getByLabel("Share for you").inputValue()).startsWith("50"));
  check("10. the split panel says what's missing in the payer panel's words", /€10\.00 still to add/.test(await sheet().innerText()));

  // 7: "By item" was off the right edge.
  const byItem = await sheet().getByRole("button", { name: "By item", exact: true }).boundingBox();
  check("7. all six ways to split are in view, By item too", Boolean(byItem && byItem.x + byItem.width <= page.viewportSize().width));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(800);
  await sheet().getByRole("button", { name: "Discard changes" }).click();
  await page.waitForTimeout(800);

  // 8: with two payers you did the sums. 10: the switch sat above the names,
  // and names not picked gave no hint.
  await payerRow().click();
  await page.waitForTimeout(800);
  const samBox = await sheet().getByRole("button", { name: "Sam", exact: true }).boundingBox();
  const switchBox = await sheet().getByRole("button", { name: "More than one person paid" }).boundingBox();
  check("10. the names come first, the switch for more than one payer under them", Boolean(samBox && switchBox && samBox.y < switchBox.y));
  await sheet().getByRole("button", { name: "More than one person paid" }).click();
  await page.waitForTimeout(300);
  // The circle is the first round thing in the row; the avatar is the second.
  const emptyCircles = await sheet()
    .locator('ul li button[aria-pressed="false"]')
    .evaluateAll((rows) => rows.filter((row) => {
      const circle = row.querySelector(":scope > span[aria-hidden].rounded-full");
      return circle && !circle.querySelector("svg");
    }).length);
  check("10. names not picked show an empty circle", emptyCircles === 3, `${emptyCircles}`);
  await sheet().getByRole("button", { name: "Sam", exact: true }).click();
  await sheet().getByLabel("Paid by you").fill("80");
  await page.waitForTimeout(300);
  check("8. you paid €80, so Sam's €40.00 fills itself in", (await sheet().getByLabel("Paid by Sam").inputValue()) === "40.00", await sheet().getByLabel("Paid by Sam").inputValue());
  await sheet().getByRole("button", { name: "Done", exact: true }).last().click();
  await page.waitForTimeout(800);

  // 9: "Paid by 2 people" hid who and how much.
  check("9. the row says who paid how much", /You €80\.00, Sam €40\.00/.test(await rowName(payerRow)), await rowName(payerRow));

  // And it saves what was shown: you €80 and Sam €40 paid; 2, 1 and 1 shares.
  await page.getByRole("button", { name: "Add expense" }).last().click();
  await page.waitForTimeout(2000);
  const saved = await page.evaluate(async (id) => {
    const ledger = await (await fetch(`/api/groups/${id}/expenses`)).json();
    const expense = (ledger.items ?? []).find((item) => item.expense?.description === "Dinner")?.expense;
    return expense
      ? {
          mode: expense.splitMode,
          paid: expense.payers.map((p) => String(p.amount)).sort(),
          shares: expense.splits.map((s) => String(s.amount)).filter((a) => a !== "0").sort(),
        }
      : null;
  }, club);
  check(
    "and it saves exactly what was shown",
    saved?.mode === "SHARES" && JSON.stringify(saved.paid) === JSON.stringify(["4000", "8000"]) && JSON.stringify(saved.shares) === JSON.stringify(["3000", "3000", "6000"]),
    JSON.stringify(saved),
  );

  // The group's list says it in the same words: you paid €80 and your share
  // is €60, so you get back €20. It used to say "you lent".
  const dinnerRow = page.getByRole("button", { name: /Dinner/ }).first();
  const rowText = await plain(dinnerRow);
  check("the group's list says you get back, not you lent", /€20\.00 you get back/.test(rowText) && !/lent/.test(rowText), rowText);

  // Activity says it too. It was built to, but the server never sent the
  // figure, so the line never showed.
  await page.goto(`${BASE}/activity`, { waitUntil: "networkidle" });
  const added = page.locator("li").filter({ hasText: "Dinner club" }).filter({ hasText: /added/ }).first();
  await added.waitFor({ timeout: 8000 }).catch(() => {});
  const addedText = await plain(added).catch(() => "");
  check("Activity says €20.00 you get back on the Dinner you added", /€20\.00 you get back/.test(addedText), addedText);

  // Someone who already has Divvy joins as the placeholder Leo, who owes €30
  // for Dinner. The figure saved for Leo moves to their account, and the
  // expense they then add shows on your Home as "you owe".
  const ghosts = await page.evaluate(async (id) => {
    const { group } = await (await fetch(`/api/groups/${id}`)).json();
    return { code: group.inviteCode, net: group.balances.net };
  }, club);
  const leoCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const leo = await leoCtx.newPage();
  leo.on("pageerror", (error) => errors.push(error.message));
  await leo.goto(BASE, { waitUntil: "networkidle" });
  const joined = await leo.evaluate(async (code) => {
    const post = (url, body) =>
      fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    await post("/api/identity", { displayName: "Leo", defaultCurrency: "EUR" });
    const preview = await (await fetch(`/api/invite/${code}`)).json();
    const ghost = preview.group?.unclaimedMembers?.find((m) => m.displayName === "Leo");
    if (!ghost) return { ok: false, preview };
    const response = await post(`/api/invite/${code}/join`, { claimPersonId: ghost.id });
    const feed = await (await fetch("/api/activity")).json();
    const dinner = feed.items.find((item) => item.type === "expense.created" && item.data.description === "Dinner");
    return { ok: response.ok, ghostId: ghost.id, yourNet: dinner?.data.yourNet ?? null, nets: dinner?.data.nets ?? null };
  }, ghosts.code);
  const leoBefore = ghosts.net[joined.ghostId] ?? null;
  check(
    "after joining as Leo, their Activity shows the Dinner figure that was Leo's",
    joined.ok && joined.yourNet !== null && joined.yourNet === leoBefore,
    JSON.stringify({ ...joined, leoBefore }),
  );
  check("and nobody else's figures are sent", joined.nets === null, JSON.stringify(joined.nets));

  await leo.goto(`${BASE}/groups/${club}`, { waitUntil: "networkidle" });
  await leo.getByRole("button", { name: "Add an expense" }).first().click();
  await leo.waitForTimeout(900);
  await leo.getByPlaceholder("What was it for?").fill("Taxi");
  await leo.getByLabel("Amount").first().fill("50");
  await leo.waitForTimeout(300);
  await leo.getByRole("button", { name: "Add expense" }).last().click();
  await leo.waitForTimeout(2000);
  await leoCtx.close();

  // Four people split €50 equally: you owe €12.50.
  await page.goto(BASE, { waitUntil: "networkidle" });
  const taxi = page.getByRole("link", { name: /Taxi/ }).first();
  await taxi.waitFor({ timeout: 8000 }).catch(() => {});
  const taxiText = await plain(taxi).catch(() => "");
  check("Home's Needs you says you owe €12.50 on Leo's Taxi", /you owe €12\.50/.test(taxiText), taxiText);
  await page.goto(`${BASE}/groups/${club}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1000);

  // With Reduce Motion on, nothing in these panels slides, grows or travels
  // (MOTION-SPEC section 6): only fades and colour changes may run.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "Add an expense" }).first().click();
  await page.waitForTimeout(900);
  await page.getByLabel("Amount").first().fill("60");
  await composer().getByRole("button", { name: "Done", exact: true }).first().click();
  const moving = [];
  const watch = async (step) => {
    await page.waitForTimeout(40);
    const found = await page.evaluate(() =>
      document.getAnimations().flatMap((animation) => {
        const frames = animation.effect?.getKeyframes?.() ?? [];
        const props = new Set(frames.flatMap((frame) => Object.keys(frame)));
        const moves = ["transform", "translate", "scale", "rotate", "top", "left", "height", "width"].filter((prop) => props.has(prop));
        return animation.playState === "running" && moves.length ? [moves.join("+")] : [];
      }),
    );
    if (found.length) moving.push(`${step}: ${found.join(", ")}`);
    await page.waitForTimeout(700);
  };
  await payerRow().click();
  await watch("opening Who paid?");
  await sheet().getByRole("button", { name: "More than one person paid" }).click();
  await watch("more than one payer");
  await sheet().getByRole("button", { name: "Leo", exact: true }).click();
  await watch("picking Leo");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(800);
  const discardPayers = sheet().getByRole("button", { name: "Discard changes" });
  if (await discardPayers.count()) await discardPayers.click();
  await page.waitForTimeout(600);
  await splitRow().click();
  await watch("opening the split");
  await sheet().getByRole("button", { name: "Percent", exact: true }).click();
  await watch("Percent");
  check("with Reduce Motion on, nothing in these panels moves", moving.length === 0, moving.join(" / "));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(800);
  const discardSplit = sheet().getByRole("button", { name: "Discard changes" });
  if (await discardSplit.count()) await discardSplit.click();
  await page.waitForTimeout(600);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(800);
  const discardExpense = sheet().getByRole("button", { name: /Discard/ });
  if (await discardExpense.count()) await discardExpense.first().click();
  await page.emulateMedia({ reducedMotion: null });
}

// "Download your data" (sign-in plan 2.3): called "Download a backup" until
// December 2026, which read like a way back in.
console.log("\nDownload your data");
{
  await page.goto(`${BASE}/account`, { waitUntil: "networkidle" });
  const you = await page.locator("body").innerText();
  check("You says Download your data, not Download a backup", /Download your data/.test(you) && !/Download (a backup|my data)/.test(you));
  check("and that you can't sign in with it", /can.t sign in with it/.test(you));
  const [file] = await Promise.all([
    page.waitForEvent("download", { timeout: 10000 }),
    page.getByRole("button", { name: /Download your data/ }).click(),
  ]);
  check("the file is named the same way", /^divvy-data-\d{4}-\d{2}-\d{2}\.json$/.test(file.suggestedFilename()), file.suggestedFilename());
  await file.delete();
}

// "Check key" in You: the key someone saved is typed or picked back in, and
// Divvy says whether it still opens this account.
console.log("\nChecking your recovery key");
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  p.on("pageerror", (error) => errors.push(error.message));
  await p.goto(BASE, { waitUntil: "networkidle" });
  const key = await p.evaluate(async () => {
    const r = await fetch("/api/identity", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: "Kit Keeper", defaultCurrency: "EUR" }),
    });
    return (await r.json()).recoveryKey;
  });
  // Nobody has shown this key works yet, so Home and You ask, on the server's word.
  await p.goto(BASE, { waitUntil: "networkidle" });
  await p.waitForTimeout(1200);
  check("Home asks a new account to back up", /Back up your account/.test(await p.locator("body").innerText()));
  await p.goto(`${BASE}/account`, { waitUntil: "networkidle" });
  const youBefore = await p.locator("body").innerText();
  check(
    "and You asks to check the key, without an \"I've already saved it\"",
    /Check that the recovery key you saved/.test(youBefore) && !/already saved it/.test(youBefore),
  );
  await p.getByRole("button", { name: /^Recovery key/ }).click();
  const dialog = p.getByRole("dialog");
  await dialog.getByRole("button", { name: "Check key" }).waitFor();
  const words = await dialog.innerText();
  check("making a new key no longer says other phones are signed out", /stay signed in/.test(words) && !/will be signed out/.test(words));

  await dialog.getByLabel(/Paste your recovery key/).fill(`dvy_${"a".repeat(43)}`);
  await dialog.getByRole("button", { name: "Check key" }).click();
  await dialog.getByText(/isn.t this account.s recovery key/).waitFor({ timeout: 10000 }).catch(() => {});
  check("a wrong key is refused, in the sheet", await dialog.getByText(/isn.t this account.s recovery key/).isVisible());

  const fileInput = dialog.locator('input[type="file"]');
  await fileInput.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("milk, eggs, bread") });
  // The file is read after the pick returns, so the answer comes a moment later.
  await dialog.getByText(/no Divvy recovery key in that file/).waitFor({ timeout: 5000 }).catch(() => {});
  check("a file with no key in it says so", await dialog.getByText(/no Divvy recovery key in that file/).isVisible());

  const saved = `Divvy recovery key\n\n${key}\n\nAnyone with this key can open your Divvy account. Keep it private.\n`;
  // Through the button, as a person would: it must open the file picker.
  const [chooser] = await Promise.all([
    p.waitForEvent("filechooser", { timeout: 5000 }),
    dialog.getByRole("button", { name: "Choose the file you saved" }).click(),
  ]);
  await chooser.setFiles({ name: "divvy-recovery-key.txt", mimeType: "text/plain", buffer: Buffer.from(saved) });
  await p
    .waitForFunction((k) => document.querySelector('[role="dialog"] textarea')?.value === k, key, { timeout: 5000 })
    .catch(() => {});
  check("choosing the saved file puts just the key in the box", (await dialog.getByLabel(/Paste your recovery key/).inputValue()) === key);
  await dialog.getByRole("button", { name: "Check key" }).click();
  await dialog.getByText(/That.s your key, and it works/).waitFor({ timeout: 10000 }).catch(() => {});
  check("the right key is confirmed, in the sheet", await dialog.getByText(/That.s your key, and it works/).isVisible());

  await dialog.getByLabel(/Paste your recovery key/).fill(`Divvy key: ${key} (keep safe)`);
  await dialog.getByRole("button", { name: "Check key" }).click();
  await dialog.getByText(/That.s your key, and it works/).waitFor({ timeout: 10000 }).catch(() => {});
  check("a key pasted with words around it still works", await dialog.getByText(/That.s your key, and it works/).isVisible());
  const youAfter = await p.locator("body").innerText();
  check("You stops asking once the key works", !/Check that the recovery key you saved/.test(youAfter));
  await p.goto(BASE, { waitUntil: "networkidle" });
  await p.waitForTimeout(1200);
  check("and so does Home", !/Back up your account/.test(await p.locator("body").innerText()));

  // A new key, shared from the sheet in one tap (RULES G3).
  await p.goto(`${BASE}/account`, { waitUntil: "networkidle" });
  await p.evaluate(() => {
    navigator.canShare = (data) => Boolean(data?.files);
    navigator.share = async (data) => { window.__sharedText = await data.files[0].text(); };
  });
  await p.getByRole("button", { name: /^Recovery key/ }).click();
  await dialog.getByRole("button", { name: "Make a new recovery key" }).click();
  await dialog.getByRole("button", { name: "Save to Notes or Files" }).waitFor({ timeout: 10000 }).catch(() => {});
  const newKey = /dvy_[A-Za-z0-9_-]{43}/.exec(await dialog.innerText())?.[0];
  check("a new key can be shared from the sheet", await dialog.getByRole("button", { name: "Save to Notes or Files" }).isVisible());
  await dialog.getByRole("button", { name: "Save to Notes or Files" }).click();
  await p.waitForFunction(() => window.__sharedText, null, { timeout: 5000 }).catch(() => {});
  const sharedText = await p.evaluate(() => window.__sharedText ?? "");
  check("and it's the new key that goes", Boolean(newKey) && newKey !== key && sharedText.includes(newKey), sharedText.slice(0, 60));
  await ctx.close();
}

check("no errors in the browser console", errors.length === 0, errors.slice(0, 3).join(" / "));
console.log(`\n${passed} passed, ${failed} failed`);
await browser.close();
process.exit(failed ? 1 : 0);
