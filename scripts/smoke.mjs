/**
 * End-to-end smoke test.
 *
 * Drives the real HTTP API the way the app does: three people set up, one
 * creates a group with a placeholder member, they file expenses using every
 * split mode, one of them joins by claiming the placeholder, and everybody
 * settles up.
 *
 * The assertions are about the properties that have to hold no matter what:
 *   - net balances across a group always sum to exactly zero;
 *   - every split conserves the total to the minor unit;
 *   - claiming a placeholder preserves the debts already filed against it;
 *   - settling the plan leaves everyone at zero.
 *
 * Run against a server started with `npm start` (or `npm run dev`):
 *   node scripts/smoke.mjs [baseUrl]
 */

const BASE = process.argv[2] ?? "http://localhost:3000";

let passed = 0;
let failed = 0;

function check(name, condition, detail) {
  if (condition) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

/** A person is just a cookie jar, which is the whole point of the auth model. */
let nextAddress = 1;

function makeClient() {
  let cookie = "";
  // Each person arrives from their own address, as real people do. Sign-up is
  // now limited per address, so a suite that ran everybody through one would
  // be testing the limiter rather than the app.
  const address = `192.0.2.${nextAddress++ % 250}`;
  return {
    get cookie() {
      return cookie;
    },
    address,
    async call(path, options = {}) {
      const response = await fetch(`${BASE}${path}`, {
        method: options.method ?? "GET",
        headers: {
          ...(options.body ? { "Content-Type": "application/json" } : {}),
          ...(cookie ? { Cookie: cookie } : {}),
          "X-Forwarded-For": address,
          ...(options.headers ?? {}),
        },
        body: options.body ? JSON.stringify(options.body) : undefined,
        redirect: "manual",
      });

      const setCookie = response.headers.get("set-cookie");
      if (setCookie) {
        const match = /divvy_id=([^;]*)/.exec(setCookie);
        if (match) cookie = `divvy_id=${match[1]}`;
      }

      const text = await response.text();
      let json;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = text;
      }

      if (!response.ok && !options.allowError) {
        throw new Error(
          `${options.method ?? "GET"} ${path} -> ${response.status}: ${
            typeof json === "object" ? JSON.stringify(json) : json
          }`,
        );
      }
      return { status: response.status, body: json };
    },
  };
}

const sum = (values) => values.reduce((total, value) => total + BigInt(value), 0n);

/** The group's whole-group spend, for comparing against a personal budget. */
const stats0 = (response) => response.body.stats.totalSpend;

async function main() {
  console.log(`\nDivvy smoke test against ${BASE}\n`);

  // -- Identities -----------------------------------------------------------
  console.log("Identity");
  const priya = makeClient();
  const ravi = makeClient();
  const tom = makeClient();

  const priyaSetup = await priya.call("/api/identity", {
    method: "POST",
    body: { displayName: "Priya", defaultCurrency: "EUR" },
  });
  check("creates an identity with no signup", priyaSetup.status === 201);
  check("returns a recovery key exactly once", Boolean(priyaSetup.body.recoveryKey));
  const priyaKey = priyaSetup.body.recoveryKey;
  const priyaId = priyaSetup.body.me.id;

  await ravi.call("/api/identity", { method: "POST", body: { displayName: "Ravi" } });
  await tom.call("/api/identity", { method: "POST", body: { displayName: "Tom" } });
  const raviId = (await ravi.call("/api/identity")).body.me.id;
  const tomId = (await tom.call("/api/identity")).body.me.id;

  const anonymous = makeClient();
  const unauthorised = await anonymous.call("/api/dashboard", { allowError: true });
  check("rejects an unknown device with 401", unauthorised.status === 401);

  // Asking a passkey whether it's backed up needs a signed-in device and a
  // real passkey answer; anything else is refused with words, not a crash.
  const checkSignedOut = await anonymous.call("/api/identity/passkeys/check", {
    method: "POST",
    body: { response: { id: "x" } },
    allowError: true,
  });
  check("checking a passkey's backup needs you signed in", checkSignedOut.status === 401, String(checkSignedOut.status));
  const checkNoAnswer = await ravi.call("/api/identity/passkeys/check", {
    method: "POST",
    body: {},
    allowError: true,
  });
  check("and a passkey's answer", checkNoAnswer.status === 422, String(checkNoAnswer.status));

  // Restoring on a "new device" must land on the same person.
  const restored = makeClient();
  const restore = await restored.call("/api/identity/restore", {
    method: "POST",
    body: { recoveryKey: priyaKey },
  });
  check("restores the same identity from a recovery key", restore.body.me.id === priyaId);

  // "Check my key": only your own current key passes, and a pass is kept.
  const keyChecked = await priya.call("/api/identity/recovery/check", {
    method: "POST",
    body: { recoveryKey: priyaKey },
  });
  check("checking your own key says when it was shown to work", keyChecked.status === 200 && Boolean(keyChecked.body.checkedAt));
  const othersKey = await ravi.call("/api/identity/recovery/check", {
    method: "POST",
    body: { recoveryKey: priyaKey },
    allowError: true,
  });
  check("someone else's key is refused, without saying whose it is", othersKey.status === 422 && !/Priya/.test(JSON.stringify(othersKey.body)), String(othersKey.status));
  const keySignedOut = await anonymous.call("/api/identity/recovery/check", {
    method: "POST",
    body: { recoveryKey: priyaKey },
    allowError: true,
  });
  check("checking a key needs you signed in", keySignedOut.status === 401, String(keySignedOut.status));
  // RULES G1: the server knows who has a way back in.
  const raviWayBack = (await ravi.call("/api/dashboard")).body.wayBack;
  check("G1: an account whose key nobody has shown works is asked to back up", raviWayBack === "check-key", String(raviWayBack));
  const priyaWayBack = (await priya.call("/api/dashboard")).body.wayBack;
  check("G1: one whose key was checked is not", priyaWayBack === "safe", String(priyaWayBack));

  // -- Group with a placeholder --------------------------------------------
  console.log("\nGroups");
  const created = await priya.call("/api/groups", {
    method: "POST",
    body: {
      name: "Lisbon 2026",
      kind: "trip",
      emoji: "🏝️",
      currency: "EUR",
      simplifyDebts: true,
      // Sam has not installed anything yet, and should not need to.
      placeholderNames: ["Sam"],
    },
  });
  check("creates a group", created.status === 201);
  const groupId = created.body.group.id;
  const inviteCode = created.body.group.inviteCode;
  // Words for reading aloud, plus a random tail so the code cannot be guessed.
  check("issues a readable invite code", /^[a-z]+-[a-z]+-\d+-[a-z0-9]{4}$/.test(inviteCode), inviteCode);

  await priya.call(`/api/groups/${groupId}/members`, {
    method: "POST",
    body: { inviteCode: (await ravi.call("/api/identity")).body.me.inviteCode },
  });

  let group = (await priya.call(`/api/groups/${groupId}`)).body.group;
  const samId = group.members.find((m) => m.displayName === "Sam").id;
  check("group has three members", group.members.length === 3, String(group.members.length));
  check("placeholder is flagged as a ghost", group.members.find((m) => m.id === samId).isGhost);

  // -- Expenses, one per split mode ----------------------------------------
  console.log("\nSplit modes");

  // EQUAL: 100.00 three ways -> 33.34 / 33.33 / 33.33, payer absorbs the cent.
  const equal = await priya.call("/api/expenses", {
    method: "POST",
    body: {
      groupId,
      description: "Dinner",
      amount: "10000",
      currency: "EUR",
      splitMode: "EQUAL",
      payers: [{ personId: priyaId, amount: "10000" }],
      splits: [
        { personId: priyaId, amount: "3334", included: true },
        { personId: raviId, amount: "3333", included: true },
        { personId: samId, amount: "3333", included: true },
      ],
    },
  });
  check("files an equal split", equal.status === 201);
  check(
    "equal split conserves the total",
    sum(equal.body.expense.splits.map((s) => s.amount)) === 10000n,
  );

  // Server must reject a split that does not add up — the one invariant that
  // would silently corrupt every balance downstream.
  const broken = await priya.call("/api/expenses", {
    method: "POST",
    allowError: true,
    body: {
      groupId,
      description: "Broken",
      amount: "10000",
      currency: "EUR",
      splitMode: "EXACT",
      payers: [{ personId: priyaId, amount: "10000" }],
      splits: [{ personId: priyaId, amount: "4000" }, { personId: raviId, amount: "4000" }],
    },
  });
  check("rejects a split that does not add up", broken.status === 422, String(broken.status));

  const brokenPayer = await priya.call("/api/expenses", {
    method: "POST",
    allowError: true,
    body: {
      groupId,
      description: "Broken payer",
      amount: "10000",
      currency: "EUR",
      splitMode: "EQUAL",
      payers: [{ personId: priyaId, amount: "9000" }],
      splits: [{ personId: priyaId, amount: "10000" }],
    },
  });
  check("rejects payers that do not add up", brokenPayer.status === 422);

  // SHARES: Ravi counts double.
  await ravi.call("/api/expenses", {
    method: "POST",
    body: {
      groupId,
      description: "Taxi",
      amount: "4000",
      currency: "EUR",
      splitMode: "SHARES",
      payers: [{ personId: raviId, amount: "4000" }],
      splits: [
        { personId: priyaId, amount: "1000", included: true, weight: 1 },
        { personId: raviId, amount: "2000", included: true, weight: 2 },
        { personId: samId, amount: "1000", included: true, weight: 1 },
      ],
    },
  });

  // ITEMIZED: a receipt, with tax shared by consumption.
  await priya.call("/api/expenses", {
    method: "POST",
    body: {
      groupId,
      description: "Lunch receipt",
      amount: "5000",
      currency: "EUR",
      splitMode: "ITEMIZED",
      payers: [{ personId: priyaId, amount: "5000" }],
      splits: [
        { personId: priyaId, amount: "3750", included: true },
        { personId: samId, amount: "1250", included: true },
      ],
      items: [
        { name: "Steak", amount: "3000", participantIds: [priyaId] },
        { name: "Soup", amount: "1000", participantIds: [samId] },
      ],
    },
  });

  // Multi-currency: a GBP expense inside a EUR group.
  const fx = await priya.call("/api/expenses", {
    method: "POST",
    body: {
      groupId,
      description: "Airport transfer",
      amount: "6000",
      currency: "GBP",
      exchangeRate: "1.18",
      splitMode: "EQUAL",
      payers: [{ personId: priyaId, amount: "6000" }],
      splits: [
        { personId: priyaId, amount: "2000", included: true },
        { personId: raviId, amount: "2000", included: true },
        { personId: samId, amount: "2000", included: true },
      ],
    },
  });
  check(
    "converts a foreign-currency expense into the group currency",
    fx.body.expense.convertedAmount === "7080",
    `got ${fx.body.expense.convertedAmount}, expected 7080`,
  );

  const missingRate = await priya.call("/api/expenses", {
    method: "POST",
    allowError: true,
    body: {
      groupId,
      description: "No rate",
      amount: "1000",
      currency: "JPY",
      splitMode: "EQUAL",
      payers: [{ personId: priyaId, amount: "1000" }],
      splits: [{ personId: priyaId, amount: "1000", included: true }],
    },
  });
  check("requires a rate for a foreign currency", missingRate.status === 422);

  // -- Balances -------------------------------------------------------------
  console.log("\nBalances");
  group = (await priya.call(`/api/groups/${groupId}`)).body.group;
  const nets = Object.values(group.balances.net);
  check("net balances sum to exactly zero", sum(nets) === 0n, `sum=${sum(nets)}`);
  check(
    "simplified plan needs at most n-1 transfers",
    group.balances.simplified.length <= group.members.length - 1,
  );

  // The simplified plan must reproduce the same net position for everyone.
  const replay = new Map();
  for (const edge of group.balances.simplified) {
    replay.set(edge.fromPersonId, (replay.get(edge.fromPersonId) ?? 0n) - BigInt(edge.amount));
    replay.set(edge.toPersonId, (replay.get(edge.toPersonId) ?? 0n) + BigInt(edge.amount));
  }
  const replayMatches = Object.entries(group.balances.net).every(
    ([personId, value]) => (replay.get(personId) ?? 0n) === BigInt(value),
  );
  check("simplified plan reproduces every net position", replayMatches);

  const samNetBefore = BigInt(group.balances.net[samId] ?? "0");
  check("the placeholder has accrued real debt", samNetBefore !== 0n, `net=${samNetBefore}`);

  // -- Claiming the placeholder --------------------------------------------
  console.log("\nClaiming a placeholder");
  const preview = await tom.call(`/api/invite/${inviteCode}`);
  check(
    "invite preview lists unclaimed names",
    preview.body.group.unclaimedMembers.some((m) => m.id === samId),
  );

  await tom.call(`/api/invite/${inviteCode}/join`, {
    method: "POST",
    body: { claimPersonId: samId },
  });

  group = (await priya.call(`/api/groups/${groupId}`)).body.group;
  check("group still has three members after the merge", group.members.length === 3);
  check("the ghost is gone", !group.members.some((m) => m.id === samId));
  check(
    "the claimer inherited the ghost's exact balance",
    BigInt(group.balances.net[tomId] ?? "0") === samNetBefore,
    `${group.balances.net[tomId]} vs ${samNetBefore}`,
  );
  check("balances still sum to zero after the merge", sum(Object.values(group.balances.net)) === 0n);

  // -- Idempotent replay ----------------------------------------------------
  console.log("\nOffline replay");
  const payload = {
    id: `exp_smoke_replay_${Date.now().toString(36)}`,
    groupId,
    description: "Replayed coffee",
    amount: "600",
    currency: "EUR",
    splitMode: "EQUAL",
    payers: [{ personId: priyaId, amount: "600" }],
    splits: [
      { personId: priyaId, amount: "300", included: true },
      { personId: raviId, amount: "300", included: true },
    ],
  };
  const first = await priya.call("/api/expenses", { method: "POST", body: payload });
  const second = await priya.call("/api/expenses", { method: "POST", body: payload });
  check("a replayed mutation returns the same row", first.body.expense.id === second.body.expense.id);

  const ledger = (await priya.call(`/api/groups/${groupId}/expenses`)).body;
  const replayCount = ledger.items.filter(
    (item) => item.expense?.description === "Replayed coffee",
  ).length;
  check("a replayed mutation is not filed twice", replayCount === 1, `found ${replayCount}`);

  // -- Settling up ----------------------------------------------------------
  console.log("\nSettling up");
  group = (await priya.call(`/api/groups/${groupId}`)).body.group;
  const clients = { [priyaId]: priya, [raviId]: ravi, [tomId]: tom };

  for (const edge of group.balances.simplified) {
    const payer = clients[edge.fromPersonId] ?? priya;
    await payer.call("/api/settlements", {
      method: "POST",
      body: {
        groupId,
        fromPersonId: edge.fromPersonId,
        toPersonId: edge.toPersonId,
        amount: edge.amount,
        currency: "EUR",
        method: "Bank transfer",
      },
    });
  }

  group = (await priya.call(`/api/groups/${groupId}`)).body.group;
  const allZero = Object.values(group.balances.net).every((value) => BigInt(value) === 0n);
  check("settling the plan leaves everyone at zero", allZero, JSON.stringify(group.balances.net));
  check("nothing outstanding remains", group.balances.simplified.length === 0);

  // -- Access control -------------------------------------------------------
  console.log("\nAccess control");
  const outsider = makeClient();
  const outsiderSetup = await outsider.call("/api/identity", {
    method: "POST",
    body: { displayName: "Stranger" },
  });
  const outsiderId = outsiderSetup.body.me.id;
  const denied = await outsider.call(`/api/groups/${groupId}`, { allowError: true });
  check("a non-member cannot read the group", denied.status === 403, String(denied.status));

  const deniedExpense = await outsider.call("/api/expenses", {
    method: "POST",
    allowError: true,
    body: {
      groupId,
      description: "Sneaky",
      amount: "1000",
      currency: "EUR",
      splitMode: "EQUAL",
      payers: [{ personId: priyaId, amount: "1000" }],
      splits: [{ personId: priyaId, amount: "1000", included: true }],
    },
  });
  check("a non-member cannot file into the group", deniedExpense.status === 403);

  // A direct expense used to create the friendship *before* checking whether
  // the caller was entitled to involve that person, which made the check
  // self-satisfying: a person id was enough to attach a debt to a stranger.
  const deniedDirect = await outsider.call("/api/expenses", {
    method: "POST",
    allowError: true,
    body: {
      friendId: priyaId,
      description: "Unsolicited",
      amount: "5000",
      currency: "EUR",
      splitMode: "EQUAL",
      payers: [{ personId: outsiderId, amount: "5000" }],
      splits: [
        { personId: outsiderId, amount: "2500", included: true },
        { personId: priyaId, amount: "2500", included: true },
      ],
    },
  });
  check(
    "a stranger cannot file a direct expense against someone",
    deniedDirect.status === 403,
    String(deniedDirect.status),
  );

  /*
   * Restoring is a write, and a refusal has to come before the reply.
   *
   * Both restore routes answered an already-live record with an idempotent
   * 200 *and the record attached* — placed above the entitlement check, so a
   * stranger holding an id got the description, the amount and every share
   * back while the delete and edit on the same row correctly refused. A
   * request that changes nothing is still not a read anybody may perform.
   */
  const strangerRestore = await outsider.call(
    `/api/expenses/${equal.body.expense.id}/restore`,
    { method: "POST", allowError: true },
  );
  check(
    "a non-member cannot restore — nor read — a live expense",
    strangerRestore.status === 403,
    `${strangerRestore.status} ${JSON.stringify(strangerRestore.body).slice(0, 90)}`,
  );

  const strangerFriends = (await outsider.call("/api/dashboard")).body.friends;
  check(
    "the refused expense left no friendship behind",
    !strangerFriends.some((friend) => friend.id === priyaId),
    JSON.stringify(strangerFriends.map((f) => f.name)),
  );

  const deniedSettlement = await outsider.call("/api/settlements", {
    method: "POST",
    allowError: true,
    body: {
      fromPersonId: priyaId,
      toPersonId: outsiderId,
      amount: "5000",
      currency: "EUR",
    },
  });
  check(
    "a stranger cannot record a payment from someone",
    deniedSettlement.status >= 400,
    String(deniedSettlement.status),
  );

  // -- Pagination -----------------------------------------------------------
  //
  // The regression this guards: the ledger merges two tables and used to page
  // on `date` alone with a strict `<`. Rows sharing the boundary timestamp were
  // trimmed off page one and then filtered out of page two, so they vanished
  // from history entirely while still counting towards every balance.
  console.log("\nPagination");

  const paging = await priya.call("/api/groups", {
    method: "POST",
    body: {
      name: "Same Day",
      kind: "event",
      emoji: "📅",
      currency: "EUR",
      simplifyDebts: false,
      placeholderNames: [],
    },
  });
  const pagingGroupId = paging.body.group.id;
  await priya.call(`/api/groups/${pagingGroupId}/members`, {
    method: "POST",
    body: { inviteCode: (await ravi.call("/api/identity")).body.me.inviteCode },
  });

  // Every row on the same instant, which is what makes the tiebreak load-bearing.
  const sameInstant = "2026-05-01T12:00:00.000Z";
  const PAGE_SIZE = 40;
  const rowCount = PAGE_SIZE + 5;

  for (let index = 0; index < rowCount; index++) {
    await priya.call("/api/expenses", {
      method: "POST",
      body: {
        groupId: pagingGroupId,
        description: `Round ${index}`,
        amount: "1000",
        currency: "EUR",
        splitMode: "EQUAL",
        date: sameInstant,
        payers: [{ personId: priyaId, amount: "1000" }],
        splits: [
          { personId: priyaId, amount: "500", included: true },
          { personId: raviId, amount: "500", included: true },
        ],
      },
    });
  }

  // A settlement on the same instant too: it is the row type most likely to be
  // swallowed, because it comes from the other table.
  await priya.call("/api/settlements", {
    method: "POST",
    body: {
      groupId: pagingGroupId,
      fromPersonId: raviId,
      toPersonId: priyaId,
      amount: "2500",
      currency: "EUR",
      date: sameInstant,
    },
  });

  const expected = rowCount + 1;

  const firstPage = (await priya.call(`/api/groups/${pagingGroupId}/expenses`)).body;
  check("first page is full", firstPage.items.length === PAGE_SIZE, String(firstPage.items.length));
  check("first page offers a cursor", Boolean(firstPage.nextCursor), String(firstPage.nextCursor));

  const seen = new Map();
  let cursor = null;
  let pages = 0;
  do {
    const suffix = cursor ? `?before=${encodeURIComponent(cursor)}` : "";
    const body = (await priya.call(`/api/groups/${pagingGroupId}/expenses${suffix}`)).body;
    for (const item of body.items) seen.set(item.id, (seen.get(item.id) ?? 0) + 1);
    cursor = body.nextCursor;
    pages++;
  } while (cursor && pages < 10);

  check("paging terminates", cursor === null, `stopped after ${pages} pages`);
  check(
    "every row on the same timestamp is reachable",
    seen.size === expected,
    `saw ${seen.size} of ${expected}`,
  );
  check(
    "no row is served twice across pages",
    [...seen.values()].every((count) => count === 1),
  );
  check(
    "the settlement survives the merge",
    [...seen.keys()].some((id) => id.startsWith("stl")),
  );

  // A mangled cursor is a client mistake, not a server error: it should fall
  // back to the first page rather than 500.
  const junk = await priya.call(
    `/api/groups/${pagingGroupId}/expenses?before=not-a-date`,
    { allowError: true },
  );
  check("a junk cursor falls back to the first page", junk.status === 200, String(junk.status));

  // -- A group for the sections below ---------------------------------------
  //
  // Everything from here on files expenses that leave a balance outstanding,
  // and the Lisbon group has just been settled to zero for the lifecycle
  // assertion at the end. Keeping them apart means neither test has to know
  // about the other.
  const extras = await priya.call("/api/groups", {
    method: "POST",
    body: {
      name: "Household",
      kind: "home",
      emoji: "🏠",
      currency: "EUR",
      simplifyDebts: false,
      placeholderNames: [],
    },
  });
  const homeId = extras.body.group.id;
  await priya.call(`/api/groups/${homeId}/members`, {
    method: "POST",
    body: { inviteCode: (await ravi.call("/api/identity")).body.me.inviteCode },
  });
  // Tom joins too but stays out of every expense below, so the nudge assertions
  // have a genuine bystander - a group member who is party to neither side.
  await priya.call(`/api/groups/${homeId}/members`, {
    method: "POST",
    body: { inviteCode: (await tom.call("/api/identity")).body.me.inviteCode },
  });

  // -- Attachments ----------------------------------------------------------
  //
  // Receipts routinely carry card digits and home addresses, so both halves
  // matter: who may fetch one, and that there is a way to take it back off.
  console.log("\nAttachments");

  // A 1x1 PNG. Small enough to inline, real enough to survive decoding.
  const pixel =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

  const withReceipt = await priya.call("/api/expenses", {
    method: "POST",
    body: {
      groupId: homeId,
      description: "Taxi with receipt",
      amount: "2000",
      currency: "EUR",
      splitMode: "EQUAL",
      payers: [{ personId: priyaId, amount: "2000" }],
      splits: [
        { personId: priyaId, amount: "1000", included: true },
        { personId: raviId, amount: "1000", included: true },
      ],
      attachments: [{ filename: "receipt.png", mimeType: "image/png", dataUrl: pixel }],
    },
  });
  const receipt = withReceipt.body.expense.attachments[0];
  check("an expense stores its receipt", Boolean(receipt), JSON.stringify(receipt));

  const receiptFetch = await fetch(`${BASE}${receipt.url}`, {
    headers: { Cookie: priya.cookie },
  });
  check("a member can fetch the receipt", receiptFetch.status === 200);
  check(
    "the receipt is served as an image",
    (receiptFetch.headers.get("content-type") ?? "").startsWith("image/"),
  );

  const receiptDenied = await fetch(`${BASE}${receipt.url}`, {
    headers: { Cookie: outsider.cookie },
  });
  check("a non-member cannot fetch the receipt", receiptDenied.status === 403);

  const receiptDeleteDenied = await outsider.call(receipt.url, {
    method: "DELETE",
    allowError: true,
  });
  check("a non-member cannot delete the receipt", receiptDeleteDenied.status === 403);

  const receiptDeleted = await priya.call(receipt.url, { method: "DELETE" });
  check("a member can delete the receipt", receiptDeleted.status === 200);

  // Deleting twice is what the offline outbox does on replay.
  const receiptDeletedAgain = await priya.call(receipt.url, {
    method: "DELETE",
    allowError: true,
  });
  check("deleting a receipt twice is not an error", receiptDeletedAgain.status === 200);

  const afterDelete = (await priya.call(`/api/expenses/${withReceipt.body.expense.id}`)).body;
  check("the expense survives its receipt being removed", afterDelete.expense.id === withReceipt.body.expense.id);
  check("the receipt is gone from the expense", afterDelete.expense.attachments.length === 0);

  // -- Comments -------------------------------------------------------------
  console.log("\nComments");
  const expenseForComments = withReceipt.body.expense.id;
  await priya.call(`/api/expenses/${expenseForComments}/comments`, {
    method: "POST",
    body: { body: "Was this the airport one?" },
  });
  const comments = (await ravi.call(`/api/expenses/${expenseForComments}/comments`)).body;
  check("a comment is stored and readable by another member", comments.comments.length === 1);
  check("the comment keeps its author", comments.comments[0].personId === priyaId);

  const commentDenied = await outsider.call(`/api/expenses/${expenseForComments}/comments`, {
    method: "POST",
    allowError: true,
    body: { body: "I should not be here" },
  });
  check("a non-member cannot comment", commentDenied.status >= 400, String(commentDenied.status));

  // -- Recurring expenses ---------------------------------------------------
  //
  // The engine posts each occurrence dated when it was *due*, not when someone
  // opened the app, and catches up on months nobody looked. Both are asserted
  // by backdating the start.
  console.log("\nRecurring expenses");

  const threeMonthsAgo = new Date();
  threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);
  threeMonthsAgo.setDate(1);
  threeMonthsAgo.setHours(9, 0, 0, 0);

  const recurrence = await priya.call("/api/recurrences", {
    method: "POST",
    body: {
      groupId: homeId,
      description: "Rent",
      amount: "120000",
      currency: "EUR",
      splitMode: "EQUAL",
      payers: [{ personId: priyaId, amount: "120000" }],
      splits: [
        { personId: priyaId, amount: "60000", included: true },
        { personId: raviId, amount: "60000", included: true },
      ],
      frequency: "MONTHLY",
      interval: 1,
      startDate: threeMonthsAgo.toISOString(),
    },
  });
  check("a recurrence is created", recurrence.status === 201, String(recurrence.status));

  const listed = (await priya.call(`/api/recurrences?groupId=${homeId}`)).body;
  check("the recurrence is listed for its group", listed.recurrences.length === 1);

  const outsiderRecurrences = (await outsider.call(`/api/recurrences?groupId=${homeId}`)).body;
  check(
    "a non-member sees none of the group's recurrences",
    outsiderRecurrences.recurrences.length === 0,
  );

  // The server's own scheduler may already have posted these by now; asking
  // for a run brings them up to date either way.
  await priya.call("/api/recurrences/run", { method: "POST" });
  const rentRows = (await priya.call(`/api/groups/${homeId}/expenses?q=Rent`)).body.items;
  check("catching up posts every missed occurrence", rentRows.length >= 3, `${rentRows.length} rows`);

  // Running again must post nothing: the occurrence id is derived from the
  // recurrence and the due date, so a replay collides on the primary key.
  const firedAgain = (await priya.call("/api/recurrences/run", { method: "POST" })).body;
  check("running again posts nothing", firedAgain.posted === 0, `posted=${firedAgain.posted}`);
  const rentRowsAgain = (await priya.call(`/api/groups/${homeId}/expenses?q=Rent`)).body.items;
  check(
    "each occurrence is filed once",
    rentRowsAgain.length === rentRows.length,
    `${rentRows.length} then ${rentRowsAgain.length} rows`,
  );
  const rentDates = new Set(rentRows.map((row) => row.date.slice(0, 10)));
  check("occurrences are dated when they were due, not today", rentDates.size === rentRows.length);

  // -- Budgets --------------------------------------------------------------
  //
  // A budget tracks *your share*, not the group's spend: fronting a 1200 rent
  // you are half of must count 600.
  console.log("\nBudgets");
  // PUT, not POST: setting a budget replaces whatever was there for the same
  // scope, and an amount of zero removes it.
  const budget = await priya.call("/api/budgets", {
    method: "PUT",
    body: { groupId: homeId, amount: "1000000", currency: "EUR", period: "YEARLY" },
  });
  check("a budget is set", budget.status === 200, String(budget.status));

  const budgets = (await priya.call("/api/budgets")).body.budgets;
  check("the budget reports spending", budgets.length === 1 && BigInt(budgets[0].spent) > 0n,
    JSON.stringify(budgets[0]));
  check(
    "the budget counts only the viewer's share",
    BigInt(budgets[0].spent) < BigInt(stats0(await priya.call(`/api/groups/${homeId}/stats`))),
  );

  // Setting the same scope again replaces rather than duplicating - the scope
  // columns are nullable, so a unique constraint could not enforce this.
  await priya.call("/api/budgets", {
    method: "PUT",
    body: { groupId: homeId, amount: "900000", currency: "EUR", period: "YEARLY" },
  });
  const replaced = (await priya.call("/api/budgets")).body.budgets;
  check("setting the same scope replaces the budget", replaced.length === 1, `${replaced.length} budgets`);
  check("the replacement took the new amount", replaced[0].amount === "900000", replaced[0].amount);

  await priya.call("/api/budgets", {
    method: "PUT",
    body: { groupId: homeId, amount: "0", currency: "EUR", period: "YEARLY" },
  });
  const cleared = (await priya.call("/api/budgets")).body.budgets;
  check("a zero amount removes the budget", cleared.length === 0, `${cleared.length} budgets`);

  // -- People and rates -----------------------------------------------------
  console.log("\nPeople and rates");
  const people = (await priya.call("/api/dashboard")).body.people;
  check("visible people include every group member", people.length >= 3, `${people.length} people`);
  check(
    "a stranger is not in the visible set",
    !people.some((person) => person.id === outsiderId),
  );

  const rate = await priya.call("/api/rates?base=EUR&quote=USD", { allowError: true });
  check("the rates endpoint answers", rate.status === 200, String(rate.status));

  // `base` is interpolated into an outbound provider URL and used as a cache
  // primary key, so anything that is not three letters has to stop here rather
  // than reshape the request the server makes or add a row to the rate table.
  for (const bogus of ["../../../v6/latest/USD", "US", "USDX", "US%2F", "usd?x=1"]) {
    const answer = await priya.call(
      `/api/rates?base=${encodeURIComponent(bogus)}&quote=USD`,
      { allowError: true },
    );
    check(
      `a malformed currency code is refused a lookup (${bogus})`,
      answer.status === 200 && answer.body.rate === null,
      `${answer.status} ${JSON.stringify(answer.body?.rate)}`,
    );
  }

  // A zero exchange rate stores a real amount and converts it to nothing: the
  // expense shows in the ledger and moves no balance.
  const zeroRate = await priya.call("/api/expenses", {
    method: "POST",
    body: {
      groupId,
      description: "Rate of nothing",
      amount: "5000",
      currency: "EUR",
      exchangeRate: "0",
      splitMode: "EQUAL",
      payers: [{ personId: priyaId, amount: "5000" }],
      splits: [{ personId: priyaId, amount: "5000" }],
    },
    allowError: true,
  });
  check(
    "an exchange rate of zero is refused",
    zeroRate.status === 422,
    `${zeroRate.status} ${JSON.stringify(zeroRate.body)}`,
  );

  // -- Rate limiting --------------------------------------------------------
  //
  // Invite codes are three short words, so a cap on attempts is what protects
  // them rather than entropy. Asserted here because the limiter is invisible
  // until it is the only thing standing between a guesser and every group.
  console.log("\nRate limiting");

  // The burst runs from its own source address, for two reasons: it proves the
  // limiter keys on the address rather than throttling the whole server, and it
  // keeps the allowance for every other section - and for the next run of this
  // suite - untouched. Without it, one pass would leave the real invite flow
  // rate-limited for ten minutes.
  const guesser = { "X-Forwarded-For": `203.0.113.${1 + Math.floor(Math.random() * 250)}` };

  let limited = null;
  for (let attempt = 0; attempt < 40 && !limited; attempt++) {
    const guess = await outsider.call(`/api/invite/wrong-guess-${attempt}`, {
      allowError: true,
      headers: guesser,
    });
    if (guess.status === 429) limited = guess;
  }
  check("guessing invite codes is eventually refused", Boolean(limited), "never hit 429");
  if (limited) {
    check("the refusal explains itself", typeof limited.body.error === "string");
  }

  // A different address must still be served: a limiter that throttles everyone
  // once one person guesses is a denial of service with extra steps.
  const bystander = await outsider.call(`/api/invite/${inviteCode}`, {
    allowError: true,
    headers: { "X-Forwarded-For": "198.51.100.7" },
  });
  check(
    "another address is unaffected",
    bystander.status !== 429,
    String(bystander.status),
  );

  // -- Ledger filters -------------------------------------------------------
  //
  // The endpoint has accepted `category` and `person` since it was written, but
  // nothing in the UI reached them until now. Asserted here because a filter
  // that silently returns everything looks exactly like a filter that works.
  console.log("\nLedger filters");

  // An expense deliberately excluding Ravi, so a person filter has something to
  // exclude - a group where every split includes everybody cannot tell a
  // working filter from a no-op.
  await priya.call("/api/expenses", {
    method: "POST",
    body: {
      groupId: homeId,
      description: "Solo laundry",
      amount: "500",
      currency: "EUR",
      splitMode: "EXACT",
      categoryId: "household",
      payers: [{ personId: priyaId, amount: "500" }],
      splits: [{ personId: priyaId, amount: "500", included: true }],
    },
  });

  const everything = (await priya.call(`/api/groups/${homeId}/expenses`)).body.items;
  const forRavi = (await priya.call(`/api/groups/${homeId}/expenses?person=${raviId}`)).body.items;
  const forPriya = (await priya.call(`/api/groups/${homeId}/expenses?person=${priyaId}`)).body.items;

  check(
    "a person filter excludes what they are not part of",
    forRavi.length < everything.length,
    `${forRavi.length} of ${everything.length}`,
  );
  check(
    "the excluded expense is the one left out",
    !forRavi.some((row) => row.expense?.description === "Solo laundry"),
  );
  check(
    "the payer still sees their own expense",
    forPriya.some((row) => row.expense?.description === "Solo laundry"),
  );

  const byCategory = (await priya.call(`/api/groups/${homeId}/expenses?category=household`)).body.items;
  check(
    "a category filter narrows to that category",
    byCategory.length > 0 && byCategory.length < everything.length,
    `${byCategory.length} of ${everything.length}`,
  );
  check(
    "every row in a category filter belongs to it",
    byCategory.every((row) => row.expense?.categoryId === "household"),
  );

  // Both filters and a search term at once. These used to collide: two of them
  // wanted an `OR` key on the same object literal, so the text filter was
  // silently dropped whenever a person filter was also set.
  const combined = (
    await priya.call(
      `/api/groups/${homeId}/expenses?person=${priyaId}&category=household&q=laundry`,
    )
  ).body.items;
  check(
    "person, category and search combine rather than overwrite",
    combined.length === 1 && combined[0].expense?.description === "Solo laundry",
    `${combined.length} rows`,
  );

  // -- Nudges ---------------------------------------------------------------
  //
  // "Remind" is the one feature in an expense app that turns into harassment if
  // the rules are loose, so every rule is asserted rather than assumed.
  console.log("\nNudges");

  // Ravi owes Priya in the household group (she fronted the rent).
  const nudged = await priya.call("/api/nudges", {
    method: "POST",
    body: { personId: raviId, groupId: homeId },
  });
  check("the person owed can send a reminder", nudged.status === 201, String(nudged.status));
  check("the reminder carries the real debt", BigInt(nudged.body.amount) > 0n, nudged.body.amount);

  const nudgedAgain = await priya.call("/api/nudges", {
    method: "POST",
    allowError: true,
    body: { personId: raviId, groupId: homeId },
  });
  check("a second reminder the same day is refused", nudgedAgain.status === 422, String(nudgedAgain.status));

  // The debtor cannot flip it around: Ravi owes Priya, not the other way.
  const wrongWay = await ravi.call("/api/nudges", {
    method: "POST",
    allowError: true,
    body: { personId: priyaId, groupId: homeId },
  });
  check("you cannot nudge somebody who owes you nothing", wrongWay.status === 422, String(wrongWay.status));

  const self = await priya.call("/api/nudges", {
    method: "POST",
    allowError: true,
    body: { personId: priyaId, groupId: homeId },
  });
  check("you cannot nudge yourself", self.status === 422);

  const byStranger = await outsider.call("/api/nudges", {
    method: "POST",
    allowError: true,
    body: { personId: raviId, groupId: homeId },
  });
  check("a non-member cannot nudge into the group", byStranger.status === 403, String(byStranger.status));

  // A nudge is addressed, not broadcast: it reaches the two people it concerns
  // and nobody else, even though the debt is a group one.
  const raviFeed = (await ravi.call("/api/activity")).body.items;
  const priyaFeed = (await priya.call("/api/activity")).body.items;
  const tomFeed = (await tom.call("/api/activity")).body.items;

  check(
    "the reminder reaches the person who owes",
    raviFeed.some((item) => item.type === "nudge.sent"),
  );
  check(
    "the sender sees it in their own feed",
    priyaFeed.some((item) => item.type === "nudge.sent"),
  );
  check(
    "nobody else in the group sees it",
    !tomFeed.some((item) => item.type === "nudge.sent"),
  );

  // -- Reporting ------------------------------------------------------------
  console.log("\nReporting");
  const stats = (await priya.call(`/api/groups/${groupId}/stats`)).body.stats;
  check("stats report every expense", stats.expenseCount >= 5, `count=${stats.expenseCount}`);
  check("category totals are present", stats.byCategory.length > 0);
  check(
    "category totals reconcile with the group total",
    sum(stats.byCategory.map((row) => row.total)) === BigInt(stats.totalSpend),
  );

  const csv = await fetch(`${BASE}/api/groups/${groupId}/export`, {
    headers: { Cookie: priya.cookie },
  });
  const csvText = await csv.text();
  check("CSV export is served", csv.status === 200);
  check("CSV has a header row", csvText.includes("Date,Type,Description"));
  check("CSV includes the payments", csvText.includes("Payment"));

  // D9 - read like a spreadsheet: amounts are numbers, and each person's net
  // in the group's currency adds up to the balance the app shows them.
  {
    const parseCsv = (text) => {
      const out = [];
      let row = [], cell = "", quoted = false;
      for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quoted) {
          if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
          else if (c === '"') quoted = false;
          else cell += c;
        } else if (c === '"') quoted = true;
        else if (c === ",") { row.push(cell); cell = ""; }
        else if (c === "\r" && text[i + 1] === "\n") { row.push(cell); out.push(row); row = []; cell = ""; i++; }
        else cell += c;
      }
      row.push(cell); out.push(row);
      return out;
    };
    const [head, ...lines] = parseCsv(csvText.trimStart());
    const exported = (await priya.call(`/api/groups/${groupId}`)).body.group;
    const netCol = head.indexOf(`Net (${exported.currency})`);
    const amountCols = ["Total", "Paid", "Share", "Net"].map((name) => head.indexOf(name)).concat(netCol);
    check(
      "D9: every amount in the export is a number a spreadsheet can add",
      netCol > 0 && lines.every((line) => amountCols.every((i) => /^-?\d+(\.\d+)?$/.test(line[i]))),
    );
    // The export writes every decimal place, so dropping the point gives
    // minor units, as the balances are kept.
    const byName = {};
    for (const line of lines) byName[line[head.indexOf("Person")]] = (byName[line[head.indexOf("Person")]] ?? 0) + Number(line[netCol].replace(".", ""));
    const mismatched = exported.members.filter((m) => (byName[m.displayName] ?? 0) !== Number(exported.balances.net[m.id] ?? 0));
    check("D9: each person's net in the export adds up to their balance", mismatched.length === 0, JSON.stringify({ byName, net: exported.balances.net }));
  }

  // -- Two people editing the same expense ----------------------------------
  console.log("\nConcurrent edits");
  const contested = (await priya.call(`/api/groups/${homeId}/expenses`)).body.items.find(
    (item) => item.kind === "expense",
  ).expense;

  const editPayload = (description, expectedUpdatedAt) => ({
    description,
    amount: contested.amount,
    currency: contested.currency,
    exchangeRate: contested.exchangeRate,
    splitMode: contested.splitMode,
    categoryId: contested.categoryId,
    payers: contested.payers.map((p) => ({ personId: p.personId, amount: p.amount })),
    splits: contested.splits.map((s) => ({
      personId: s.personId,
      amount: s.amount,
      included: s.included,
    })),
    ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}),
  });

  // Both people open it, so both hold the same version.
  const openedAt = contested.updatedAt;

  const firstSave = await priya.call(`/api/expenses/${contested.id}`, {
    method: "PATCH",
    body: editPayload("Renamed by Priya", openedAt),
    allowError: true,
  });
  check("the first edit succeeds", firstSave.status === 200, String(firstSave.status));
  check(
    "and moves the version",
    firstSave.body.expense.updatedAt !== openedAt,
    `${firstSave.body.expense.updatedAt} vs ${openedAt}`,
  );

  const secondSave = await ravi.call(`/api/expenses/${contested.id}`, {
    method: "PATCH",
    body: editPayload("Renamed by Ravi", openedAt),
    allowError: true,
  });
  check(
    "the second edit is refused rather than overwriting",
    secondSave.status === 409,
    String(secondSave.status),
  );
  check(
    "and says who to blame",
    JSON.stringify(secondSave.body).includes("changed by someone else, or on another of your devices"),
    JSON.stringify(secondSave.body).slice(0, 110),
  );

  const survivor = (await priya.call(`/api/expenses/${contested.id}`)).body.expense;
  check(
    "the first edit survives intact",
    survivor.description === "Renamed by Priya",
    survivor.description,
  );

  // Re-reading gives the current version, which then saves cleanly.
  const retry = await ravi.call(`/api/expenses/${contested.id}`, {
    method: "PATCH",
    body: editPayload("Renamed by Ravi", survivor.updatedAt),
    allowError: true,
  });
  check("re-opening and saving again works", retry.status === 200, String(retry.status));

  // An edit that does not say which version it was based on is refused. It
  // used to be let through "for offline replay" - which is exactly how a
  // three-day-old queued edit silently overwrote everything since.
  const replayed = await ravi.call(`/api/expenses/${contested.id}`, {
    method: "PATCH",
    body: editPayload("Replayed from the outbox", null),
    allowError: true,
  });
  check(
    "an edit with no version is refused rather than overwriting newer work",
    replayed.status === 409,
    String(replayed.status),
  );

  // The editor's own newer version is theirs to overwrite: a second offline
  // edit queued behind their first must still land.
  const ownStale = await ravi.call(`/api/expenses/${contested.id}`, {
    method: "PATCH",
    body: editPayload("Ravi again, from an older copy", survivor.updatedAt),
    allowError: true,
  });
  check(
    "an editor can overwrite their own newer version",
    ownStale.status === 200,
    `${ownStale.status} ${JSON.stringify(ownStale.body)}`,
  );

  // -- Undoing a payment ----------------------------------------------------
  console.log("\nUndoing a payment");
  const beforeUndo = (await priya.call(`/api/groups/${homeId}`)).body.group;
  const undoNetBefore = BigInt(beforeUndo.balances.net[raviId] ?? "0");

  const undoable = await priya.call("/api/settlements", {
    method: "POST",
    body: {
      groupId: homeId,
      fromPersonId: raviId,
      toPersonId: priyaId,
      amount: "1500",
      currency: beforeUndo.currency,
    },
  });
  check("a payment can be recorded", undoable.status === 201, String(undoable.status));
  const settlementId = undoable.body.settlement.id;

  const strangerStlRestore = await outsider.call(
    `/api/settlements/${settlementId}/restore`,
    { method: "POST", allowError: true },
  );
  check(
    "a non-member cannot restore — nor read — a live payment",
    strangerStlRestore.status === 403,
    `${strangerStlRestore.status} ${JSON.stringify(strangerStlRestore.body).slice(0, 90)}`,
  );

  const afterPay = (await priya.call(`/api/groups/${homeId}`)).body.group;
  check(
    "recording it moves the balance",
    BigInt(afterPay.balances.net[raviId] ?? "0") !== undoNetBefore,
  );

  const removed = await priya.call(`/api/settlements/${settlementId}`, {
    method: "DELETE",
    allowError: true,
  });
  check("the payment can be undone", removed.status === 200, String(removed.status));

  const afterUndo = (await priya.call(`/api/groups/${homeId}`)).body.group;
  check(
    "undoing it puts the balance back exactly",
    BigInt(afterUndo.balances.net[raviId] ?? "0") === undoNetBefore,
    `${afterUndo.balances.net[raviId]} vs ${undoNetBefore}`,
  );
  check(
    "and the payment leaves the ledger",
    !(await priya.call(`/api/groups/${homeId}/expenses`)).body.items.some(
      (item) => item.settlement?.id === settlementId,
    ),
  );
  // Undoing twice - an offline replay, a second tap - is a success that moves
  // nothing, rather than an error the outbox would park as a failure.
  const undoneAgain = await priya.call(`/api/settlements/${settlementId}`, {
    method: "DELETE",
    allowError: true,
  });
  const afterSecondUndo = (await priya.call(`/api/groups/${homeId}`)).body.group;
  check(
    "undoing it twice succeeds without double-counting",
    undoneAgain.status === 200 &&
      BigInt(afterSecondUndo.balances.net[raviId] ?? "0") === undoNetBefore,
    `${undoneAgain.status} ${afterSecondUndo.balances.net[raviId]}`,
  );

  // -- An expense cannot change hands ---------------------------------------
  console.log("\nScope is fixed once filed");
  const filed = (await priya.call(`/api/groups/${homeId}/expenses`)).body.items.find(
    (item) => item.kind === "expense",
  ).expense;
  const moveAttempt = await priya.call(`/api/expenses/${filed.id}`, {
    method: "PATCH",
    allowError: true,
    body: {
      groupId: groupId,
      description: filed.description,
      amount: filed.amount,
      currency: filed.currency,
      exchangeRate: filed.exchangeRate,
      splitMode: filed.splitMode,
      payers: filed.payers.map((p) => ({ personId: p.personId, amount: p.amount })),
      splits: filed.splits.map((s) => ({
        personId: s.personId,
        amount: s.amount,
        included: s.included,
      })),
    },
  });
  // The server ignores `groupId` on update. The composer used to offer the
  // change anyway, so this pins the contract the UI is now built against.
  if (moveAttempt.status === 200) {
    check(
      "an edit cannot move an expense to another group",
      moveAttempt.body.expense.groupId === homeId,
      String(moveAttempt.body.expense.groupId),
    );
  } else {
    check("an edit cannot move an expense to another group", true, "refused outright");
  }

  // -- Amounts beyond exact representation ----------------------------------
  console.log("\nMoney boundary");
  for (const [label, amount] of [
    ["one unit past the safe integer", "9007199254740992"],
    ["a 400-digit amount", "9".repeat(400)],
  ]) {
    const tooBig = await priya.call("/api/expenses", {
      method: "POST",
      allowError: true,
      body: {
        groupId: homeId,
        description: "Too big",
        amount,
        currency: beforeUndo.currency,
        splitMode: "EQUAL",
        payers: [{ personId: priyaId, amount }],
        splits: [{ personId: priyaId, amount }],
      },
    });
    check(`${label} is refused as a 422`, tooBig.status === 422, String(tooBig.status));
    check(
      `${label} says why`,
      JSON.stringify(tooBig.body).includes("too big"),
      JSON.stringify(tooBig.body).slice(0, 100),
    );
  }
  check(
    "the group still reads cleanly afterwards",
    (await priya.call(`/api/groups/${homeId}`)).status === 200,
  );

  // -- A share that is negative --------------------------------------------
  console.log("\nConservation");
  const negativeShare = await priya.call("/api/expenses", {
    method: "POST",
    allowError: true,
    body: {
      groupId: homeId,
      description: "Negative share",
      amount: "1000",
      // The group settles in EUR; a USD expense would be refused for a missing
      // exchange rate before it ever reached the share check, which would make
      // the assertion below pass without testing anything.
      currency: "EUR",
      splitMode: "EXACT",
      payers: [{ personId: priyaId, amount: "1000" }],
      // These sum to the total, so conservation alone lets them through.
      splits: [
        { personId: priyaId, amount: "2000" },
        { personId: raviId, amount: "-1000" },
      ],
    },
  });
  check(
    "a negative share is refused",
    negativeShare.status === 422,
    String(negativeShare.status),
  );
  check(
    "and the reason says so",
    JSON.stringify(negativeShare.body).includes("share can't be below zero"),
    JSON.stringify(negativeShare.body).slice(0, 120),
  );

  // -- The JSON backup ------------------------------------------------------
  console.log("\nBackup export");
  const backupResponse = await fetch(`${BASE}/api/export`, {
    headers: { Cookie: priya.cookie },
  });
  check("JSON export is served", backupResponse.status === 200, String(backupResponse.status));
  check(
    "JSON export is offered as a download",
    (backupResponse.headers.get("content-disposition") ?? "").includes("attachment"),
  );
  // Named as You names it, "Download my data" (sign-in plan 2.3).
  check(
    "and named as You names it",
    /filename="divvy-my-data-\d{4}-\d{2}-\d{2}\.json"/.test(backupResponse.headers.get("content-disposition") ?? ""),
    backupResponse.headers.get("content-disposition") ?? "no header",
  );

  const backup = JSON.parse(await backupResponse.text());
  check("backup declares its format and version", backup.format === "divvy.backup" && backup.version === 1);
  check("backup names the account", backup.account.id === priyaId);
  check("backup carries the groups", backup.groups.length > 0);
  check("backup carries the expenses", backup.expenses.length > 0);
  check(
    "backup carries the settlements",
    backup.settlements.length > 0,
    String(backup.settlements.length),
  );
  check(
    "backup lists every person it references",
    backup.expenses
      .flatMap((expense) => [
        ...expense.payers.map((payer) => payer.personId),
        ...expense.splits.map((split) => split.personId),
      ])
      .every((personId) => backup.people.some((person) => person.id === personId)),
  );
  check(
    "backup keeps money as strings, never JSON numbers",
    backup.expenses.every(
      (expense) =>
        typeof expense.amount === "string" &&
        expense.payers.every((payer) => typeof payer.amount === "string") &&
        expense.splits.every((split) => typeof split.amount === "string"),
    ),
  );
  check(
    "backup expense amounts still reconcile",
    backup.expenses
      .filter((expense) => !expense.deletedAt)
      .every((expense) => {
        const paid = expense.payers.reduce((total, payer) => total + Number(payer.amount), 0);
        return Math.abs(paid - Number(expense.amount)) < 0.005;
      }),
  );
  check(
    "backup omits the recovery key",
    !JSON.stringify(backup).toLowerCase().includes("tokenhash") &&
      backup.account.recoveryKey === undefined,
  );
  check(
    "backup lists receipts without inlining their bytes",
    backup.expenses.every((expense) =>
      expense.attachments.every(
        (attachment) => attachment.data === undefined && attachment.url.startsWith("/api/attachments/"),
      ),
    ),
  );

  const strangerBackup = await fetch(`${BASE}/api/export`);
  check(
    "the backup needs an identity",
    strangerBackup.status === 401,
    String(strangerBackup.status),
  );

  const strangerScope = makeClient();
  await strangerScope.call("/api/identity", {
    method: "POST",
    body: { displayName: "Passer-by" },
  });
  const scoped = await fetch(`${BASE}/api/export`, {
    headers: { Cookie: strangerScope.cookie },
  });
  const scopedBackup = JSON.parse(await scoped.text());
  check(
    "a backup only contains what its owner can see",
    scopedBackup.groups.length === 0 && scopedBackup.expenses.length === 0,
    `${scopedBackup.groups.length} groups, ${scopedBackup.expenses.length} expenses`,
  );

  // -- Share target ---------------------------------------------------------
  console.log("\nShare target");
  const shareForm = new FormData();
  shareForm.append("title", "Dinner");
  shareForm.append(
    "receipts",
    new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: "image/jpeg" }),
    "receipt.jpg",
  );
  const shared = await fetch(`${BASE}/share-target`, {
    method: "POST",
    body: shareForm,
    redirect: "manual",
  });
  check(
    "a share with no worker redirects instead of erroring",
    shared.status === 303,
    String(shared.status),
  );
  check(
    "the fallback share tells the app it lost the file",
    (shared.headers.get("location") ?? "").includes("share=unavailable"),
    shared.headers.get("location") ?? "",
  );

  const manifest = await (await fetch(`${BASE}/manifest.webmanifest`)).json();
  check("the manifest declares a share target", manifest.share_target?.action === "/share-target");
  check(
    "the share target accepts images and PDFs",
    manifest.share_target.params.files[0].accept.includes("image/*"),
  );
  check("the manifest claims its own links", manifest.handle_links === "preferred");
  check(
    "a link opens the tab that is already there",
    manifest.launch_handler?.client_mode === "navigate-existing",
  );
  check(
    "there is a maskable icon at both launcher sizes",
    ["192x192", "512x512"].every((size) =>
      manifest.icons.some((icon) => icon.purpose === "maskable" && icon.sizes === size),
    ),
  );

  const search = (await priya.call("/api/search?q=Dinner")).body;
  check("search finds an expense", search.items.length > 0);

  const activity = (await priya.call("/api/activity")).body;
  check("activity feed is populated", activity.items.length > 0);
  check(
    "activity records the settlements",
    activity.items.some((item) => item.type === "settlement.created"),
  );

  // -- Devices, links and sessions -----------------------------------------
  console.log("\nDevices and device links");
  {
    const link = await priya.call("/api/identity/link", { method: "POST" });
    check("a signed-in device can mint a link code", link.status === 200, String(link.status));
    check("short enough to copy by hand", /^[2-9a-kmnp-z]{8}$/.test(link.body.code), link.body.code);

    // The whole point: a second device gets in without transcribing anything.
    const newPhone = makeClient();
    const claimed = await newPhone.call(
      `/api/identity/link/${encodeURIComponent(link.body.code)}/claim`,
      { method: "POST", allowError: true },
    );
    check("a scanned code signs a second device in", claimed.status === 200, String(claimed.status));
    check(
      "and it lands on the same account, not a new one",
      claimed.body?.me?.id === priyaId,
      `${claimed.body?.me?.id} vs ${priyaId}`,
    );

    const reachesData = await newPhone.call("/api/dashboard", { allowError: true });
    check("the second device is genuinely signed in", reachesData.status === 200);

    // A bearer code that survived its first use would be a credential lying
    // around in whatever chat or camera roll it passed through.
    const replay = await makeClient().call(
      `/api/identity/link/${encodeURIComponent(link.body.code)}/claim`,
      { method: "POST", allowError: true },
    );
    check("the same code cannot be used twice", replay.status === 422, String(replay.status));

    const stranger = await makeClient().call("/api/identity/link/not-a-real-code/claim", {
      method: "POST",
      allowError: true,
    });
    check("an invented code is refused", stranger.status === 404, String(stranger.status));

    // A sign-in code is short enough to copy by hand, so this limit, with the
    // five minutes and the single use, is what makes guessing one hopeless. From
    // its own address, to leave every other section's allowance alone.
    const codeGuesser = { "X-Forwarded-For": `203.0.113.${1 + Math.floor(Math.random() * 250)}` };
    let guessesAllowed = 0;
    let guessRefused = false;
    for (let attempt = 0; attempt < 40 && !guessRefused; attempt++) {
      const guess = await makeClient().call(`/api/identity/link/aaaaaa${attempt}/claim`, {
        method: "POST",
        allowError: true,
        headers: codeGuesser,
      });
      if (guess.status === 429) guessRefused = true;
      else guessesAllowed++;
    }
    check("guessing sign-in codes is soon refused", guessRefused && guessesAllowed <= 20, String(guessesAllowed));

    const devices = await priya.call("/api/identity/devices");
    check("the account lists its devices", devices.status === 200);
    check(
      "both sessions are listed",
      devices.body.sessions.length >= 2,
      `${devices.body.sessions.length} sessions`,
    );
    check("and the recovery key is accounted for", devices.body.hasRecoveryKey === true);

    // Revoking one device must not disturb the other, which is the entire
    // reason sessions are rows rather than one shared secret. Deliberately not
    // this device: the list marks which row is the caller's own, and picking
    // blindly here signed the test out and then failed three checks later with
    // an unexplained 401 — which is precisely what `current` now prevents a
    // real person walking into.
    check(
      "the list says which device you are holding",
      devices.body.sessions.filter((s) => s.current).length === 1,
      JSON.stringify(devices.body.sessions.map((s) => s.current)),
    );
    const target = devices.body.sessions.find((s) => !s.current);
    const revoked = await priya.call(`/api/identity/devices/${target.id}`, {
      method: "DELETE",
      allowError: true,
    });
    check("a device can be revoked", revoked.status === 200, String(revoked.status));

    /*
     * Rotating the recovery key used to be the thing that signed everybody out,
     * because the cookie carried the key. It must not any more: rotating is
     * what a cautious person does, and punishing it with a mass logout is how
     * you teach people not to.
     */
    const rotated = await priya.call("/api/identity/recovery", { method: "POST" });
    check("the recovery key can be rotated", rotated.status === 200, String(rotated.status));
    const stillIn = await priya.call("/api/dashboard", { allowError: true });
    check("rotating it does not sign this device out", stillIn.status === 200, String(stillIn.status));

    // The last way in cannot be removed. Somebody tidying a list should not be
    // able to strand their own ledger with one tap.
    const lastOne = await priya.call("/api/identity/devices/does-not-exist", {
      method: "DELETE",
      allowError: true,
    });
    check("removing something that is gone says so", lastOne.status === 404, String(lastOne.status));
  }

  console.log("\nRelated origins");
  {
    const wellKnown = await priya.call("/.well-known/webauthn", { allowError: true });
    check("the related-origins file is served", wellKnown.status === 200, String(wellKnown.status));
    check(
      "and is a list, so a domain move has somewhere to declare the old address",
      Array.isArray(wellKnown.body?.origins),
      JSON.stringify(wellKnown.body),
    );
  }

  // -- Adding somebody you already know -------------------------------------
  //
  // The only way to put a person in a group used to be to type their name, and
  // a typed name creates a *placeholder*. So adding a friend you already had
  // produced a second, unclaimed copy of them, and the two collected balances
  // that could never meet. Both entry points now take a person id.
  console.log("\nAdding somebody you already know");
  {
    const peopleBefore = (await priya.call("/api/dashboard")).body.people.length;

    const atCreation = await priya.call("/api/groups", {
      method: "POST",
      body: { name: "Known people", currency: "EUR", memberIds: [raviId] },
    });
    const knownId = atCreation.body.group.id;
    const known = (await priya.call(`/api/groups/${knownId}`)).body.group;

    check(
      "a new group can include somebody you already know",
      known.members.some((member) => member.id === raviId),
      known.members.map((m) => m.displayName).join(", "),
    );
    check(
      "and it is that person, not a fresh placeholder",
      !known.members.some((member) => member.isGhost),
      JSON.stringify(known.members.map((m) => [m.displayName, m.isGhost])),
    );
    check(
      "so no second copy of them appears in your people",
      (await priya.call("/api/dashboard")).body.people.length === peopleBefore,
      `${peopleBefore} people before`,
    );

    // The same on a group that already exists.
    const later = await priya.call("/api/groups", {
      method: "POST",
      body: { name: "Added later", currency: "EUR" },
    });
    const laterId = later.body.group.id;
    const added = await priya.call(`/api/groups/${laterId}/members`, {
      method: "POST",
      body: { personId: raviId },
      allowError: true,
    });
    check("an existing group accepts a person id", added.status === 201, String(added.status));
    const laterGroup = (await priya.call(`/api/groups/${laterId}`)).body.group;
    check(
      "and adds the real person rather than a placeholder",
      laterGroup.members.some((member) => member.id === raviId && !member.isGhost),
      JSON.stringify(laterGroup.members.map((m) => [m.displayName, m.isGhost])),
    );

    // It stays an access decision, not a free-for-all.
    const stranger = await priya.call(`/api/groups/${laterId}/members`, {
      method: "POST",
      body: { personId: outsiderId },
      allowError: true,
    });
    check(
      "somebody you share nothing with is refused",
      stranger.status === 422,
      `${stranger.status} ${JSON.stringify(stranger.body)}`,
    );
    const smuggled = await priya.call("/api/groups", {
      method: "POST",
      body: { name: "Nope", currency: "EUR", memberIds: [outsiderId] },
      allowError: true,
    });
    check(
      "and cannot be smuggled in at creation either",
      smuggled.status === 422,
      `${smuggled.status} ${JSON.stringify(smuggled.body)}`,
    );
  }

  // -- Merging a placeholder into a real person -----------------------------
  //
  // Claiming only works while the person has no account. Once they have one —
  // added by a friend last month, or joined the group from a link — there is a
  // real row and a stale placeholder, and somebody has to say they are one
  // person. The names being different is the whole reason it needs saying.
  //
  // The property under test is that merging moves no money. Every other
  // member's net is identical afterwards, and the survivor's net is exactly
  // the two halves added together.
  console.log("\nMerging a placeholder");
  {
    const sansa = makeClient();
    await sansa.call("/api/identity", { method: "POST", body: { displayName: "Sansa" } });
    const sansaMe = (await sansa.call("/api/identity")).body.me;
    const sansaId = sansaMe.id;

    // Priya and Sansa know each other directly, which is how Priya is entitled
    // to say a placeholder is her.
    await priya.call(`/api/invite/${sansaMe.inviteCode}/join`, { method: "POST", body: {} });

    const trip = await priya.call("/api/groups", {
      method: "POST",
      body: {
        name: "Merge trip",
        currency: "EUR",
        memberIds: [raviId, sansaId],
        // Typed from memory a month ago, before she was on the app. The second
        // is a placeholder for somebody who never turns up, kept as the target
        // of the "into a placeholder" refusal below.
        placeholderNames: ["Sansa S", "Someone Else"],
      },
    });
    const tripId = trip.body.group.id;
    let tripGroup = (await priya.call(`/api/groups/${tripId}`)).body.group;
    const ghostId = tripGroup.members.find((m) => m.displayName === "Sansa S").id;
    const otherGhostId = tripGroup.members.find((m) => m.displayName === "Someone Else").id;

    check(
      "the group holds both the placeholder and the real person",
      Boolean(ghostId) && tripGroup.members.some((m) => m.id === sansaId),
      tripGroup.members.map((m) => `${m.displayName}${m.isGhost ? " (ghost)" : ""}`).join(", "),
    );

    // Debts on both names, and on the same expense, so the collision path in
    // payers and splits is exercised rather than only the clean repoint.
    await priya.call("/api/expenses", {
      method: "POST",
      body: {
        groupId: tripId,
        description: "Hotel",
        amount: "40000",
        currency: "EUR",
        splitMode: "EXACT",
        payers: [{ personId: priyaId, amount: "40000" }],
        splits: [
          { personId: priyaId, amount: "10000", included: true },
          { personId: raviId, amount: "10000", included: true },
          { personId: sansaId, amount: "8000", included: true },
          { personId: ghostId, amount: "8000", included: true },
          { personId: otherGhostId, amount: "4000", included: true },
        ],
      },
    });

    // The placeholder also paid for something, and so did the real account, on
    // one bill — after the merge that has to be a single payer row of the sum.
    await priya.call("/api/expenses", {
      method: "POST",
      body: {
        groupId: tripId,
        description: "Taxis",
        amount: "12000",
        currency: "EUR",
        splitMode: "EXACT",
        payers: [
          { personId: ghostId, amount: "5000" },
          { personId: sansaId, amount: "7000" },
        ],
        splits: [
          { personId: priyaId, amount: "3000", included: true },
          { personId: raviId, amount: "3000", included: true },
          { personId: sansaId, amount: "3000", included: true },
          { personId: ghostId, amount: "2000", included: true },
          { personId: otherGhostId, amount: "1000", included: true },
        ],
      },
    });

    const before = (await priya.call(`/api/groups/${tripId}`)).body.group.balances.net;
    const netBefore = (id) => BigInt(before[id] ?? "0");
    const combinedBefore = netBefore(sansaId) + netBefore(ghostId);

    check(
      "both names carry a balance before the merge",
      netBefore(ghostId) !== 0n && netBefore(sansaId) !== 0n,
      `ghost ${before[ghostId]}, real ${before[sansaId]}`,
    );

    // A stranger cannot fold a placeholder into somebody.
    const byStranger = await outsider.call(`/api/people/${ghostId}/merge`, {
      method: "POST",
      body: { intoPersonId: sansaId },
      allowError: true,
    });
    check(
      "somebody outside the group cannot merge its placeholder",
      byStranger.status === 403,
      `${byStranger.status} ${JSON.stringify(byStranger.body)}`,
    );

    // Nor can a real account be dissolved — that is somebody's login.
    const realAway = await priya.call(`/api/people/${raviId}/merge`, {
      method: "POST",
      body: { intoPersonId: sansaId },
      allowError: true,
    });
    check(
      "a real account cannot be merged away",
      realAway.status === 403,
      `${realAway.status} ${JSON.stringify(realAway.body)}`,
    );

    // Nor merged into a placeholder, which would leave the ledger pointing at
    // a row with no way to sign in.
    const intoGhost = await priya.call(`/api/people/${ghostId}/merge`, {
      method: "POST",
      body: { intoPersonId: otherGhostId },
      allowError: true,
    });
    check(
      "a placeholder cannot be merged into another placeholder",
      intoGhost.status === 403,
      `${intoGhost.status} ${JSON.stringify(intoGhost.body)}`,
    );

    const merged = await priya.call(`/api/people/${ghostId}/merge`, {
      method: "POST",
      body: { intoPersonId: sansaId },
      allowError: true,
    });
    check("the placeholder merges", merged.status === 200, JSON.stringify(merged.body));

    tripGroup = (await priya.call(`/api/groups/${tripId}`)).body.group;
    const after = tripGroup.balances.net;

    check(
      "the placeholder is gone from the group",
      !tripGroup.members.some((m) => m.id === ghostId),
      tripGroup.members.map((m) => m.displayName).join(", "),
    );
    check(
      "and gone from the people you can see",
      !(await priya.call("/api/dashboard")).body.people.some((p) => p.id === ghostId),
    );
    check(
      "the survivor's balance is exactly the two halves added up",
      BigInt(after[sansaId] ?? "0") === combinedBefore,
      `${after[sansaId]} vs ${combinedBefore}`,
    );
    check(
      "nobody else's balance moved",
      BigInt(after[priyaId] ?? "0") === netBefore(priyaId) &&
        BigInt(after[raviId] ?? "0") === netBefore(raviId) &&
        BigInt(after[otherGhostId] ?? "0") === netBefore(otherGhostId),
      `Priya ${before[priyaId]}->${after[priyaId]}, Ravi ${before[raviId]}->${after[raviId]}`,
    );
    check(
      "the group still sums to zero",
      sum(Object.values(after)) === 0n,
      JSON.stringify(after),
    );

    // The member list changed for the whole group, so the whole group sees it.
    // Recording it against `targetPersonId` would have marked it *addressed*,
    // which the feed query treats as private to the two ends of a nudge — and
    // Ravi, who is in the group and whose ledger just changed shape, would
    // have been told nothing.
    const raviSaw = (await ravi.call("/api/activity")).body.items.some(
      (item) => item.type === "member.merged",
    );
    check("another member sees that the merge happened", raviSaw);

    // The two payer rows on the taxi bill became one, rather than one of them
    // being dropped on the unique constraint.
    const taxis = (await priya.call(`/api/groups/${tripId}/expenses`)).body.items.find(
      (item) => item.kind === "expense" && item.expense.description === "Taxis",
    ).expense;
    check(
      "two payers on one bill became a single payer for the sum",
      taxis.payers.length === 1 && taxis.payers[0].amount === "12000",
      JSON.stringify(taxis.payers),
    );
    check(
      "and two shares of it became a single share for the sum",
      taxis.splits.find((split) => split.personId === sansaId)?.amount === "5000",
      JSON.stringify(taxis.splits),
    );
    check(
      "the bill still adds up after the two rows were combined",
      sum(taxis.splits.map((split) => split.amount)) === 12000n,
    );

    // Merging is not repeatable: the row is gone.
    const again = await priya.call(`/api/people/${ghostId}/merge`, {
      method: "POST",
      body: { intoPersonId: sansaId },
      allowError: true,
    });
    check(
      "merging the same placeholder twice is refused",
      again.status === 403 || again.status === 404,
      String(again.status),
    );

    // A payment recorded between the two names would become a payment to
    // oneself, so the merge stops rather than quietly deleting it.
    const second = await priya.call("/api/groups", {
      method: "POST",
      body: {
        name: "Self payment",
        currency: "EUR",
        memberIds: [sansaId],
        placeholderNames: ["Sansa Stark"],
      },
    });
    const secondId = second.body.group.id;
    const secondGhost = (await priya.call(`/api/groups/${secondId}`)).body.group.members.find(
      (m) => m.displayName === "Sansa Stark",
    ).id;
    // A debt first: somebody other than the two people can only record a
    // payment between them up to what is actually owed.
    await priya.call("/api/expenses", {
      method: "POST",
      body: {
        groupId: secondId,
        description: "Lent a tenner",
        amount: "1000",
        currency: "EUR",
        splitMode: "EXACT",
        payers: [{ personId: sansaId, amount: "1000" }],
        splits: [{ personId: secondGhost, amount: "1000", included: true }],
      },
    });
    await priya.call("/api/settlements", {
      method: "POST",
      body: {
        groupId: secondId,
        fromPersonId: secondGhost,
        toPersonId: sansaId,
        amount: "1000",
        currency: "EUR",
      },
    });
    const conflicted = await priya.call(`/api/people/${secondGhost}/merge`, {
      method: "POST",
      body: { intoPersonId: sansaId },
      allowError: true,
    });
    check(
      "a payment recorded between the two blocks the merge",
      conflicted.status === 409,
      `${conflicted.status} ${JSON.stringify(conflicted.body)}`,
    );
  }

  await auditRegressions();

  // -- Deleting a settled group --------------------------------------------
  console.log("\nLifecycle");
  const deleted = await priya.call(`/api/groups/${groupId}`, {
    method: "DELETE",
    allowError: true,
  });
  check("a settled group can be deleted", deleted.status === 200, String(deleted.status));

  console.log(`\n${passed} passed, ${failed} failed\n`);
  process.exit(failed === 0 ? 0 : 1);
}

/**
 * Every finding from the production audit (PRODUCTION-AUDIT.md), as an
 * assertion against the running server, so none of them can come back
 * unnoticed. Each check names the audit item it guards.
 */
async function auditRegressions() {
  console.log("\nProduction audit regressions");
  const tag = Date.now().toString(36);

  const alice = makeClient();
  const mallory = makeClient();
  const aliceSignUp = (await alice.call("/api/identity", { method: "POST", body: { displayName: "Alice" } })).body;
  const mallorySignUp = (await mallory.call("/api/identity", { method: "POST", body: { displayName: "Mallory" } })).body;
  const aliceMe = aliceSignUp.me;
  const malloryMe = mallorySignUp.me;

  // C8 - personal codes carry a random tail.
  check(
    "C8: personal codes are not guessable word pairs",
    /^me-[a-z]+-[a-z]+-[a-z0-9]{6}$/.test(aliceMe.inviteCode),
    aliceMe.inviteCode,
  );

  const flat = (
    await alice.call("/api/groups", {
      method: "POST",
      body: { name: "Private flat", currency: "USD", placeholderNames: ["Sam"] },
    })
  ).body.group;
  let flatDetail = (await alice.call(`/api/groups/${flat.id}`)).body.group;
  const samId = flatDetail.members.find((m) => m.displayName === "Sam").id;

  const secretWord = `nobu${tag}`;
  const dinner = (
    await alice.call("/api/expenses", {
      method: "POST",
      body: {
        groupId: flat.id,
        description: `Dinner at ${secretWord}`,
        notes: "card ending 4242",
        amount: "50000",
        currency: "USD",
        splitMode: "EQUAL",
        payers: [{ personId: aliceMe.id, amount: "50000" }],
        splits: [
          { personId: aliceMe.id, amount: "25000", included: true },
          { personId: samId, amount: "25000", included: true },
        ],
      },
    })
  ).body.expense;

  // C1 - search stays inside what the caller can see.
  const malloryFound = (await mallory.call(`/api/search?q=${secretWord}`)).body.items;
  check("C1: search never returns another person's expenses", malloryFound.length === 0, JSON.stringify(malloryFound.map((e) => e.description)));
  const aliceFound = (await alice.call(`/api/search?q=${secretWord}`)).body.items;
  check("C1: search still finds your own", aliceFound.some((e) => e.id === dinner.id));

  // C2 - quoting somebody else's id in a create discloses nothing.
  const malloryGroup = (await mallory.call("/api/groups", { method: "POST", body: { name: "Mine", currency: "USD" } })).body.group;
  const hijack = await mallory.call("/api/expenses", {
    method: "POST",
    allowError: true,
    body: {
      id: dinner.id,
      groupId: malloryGroup.id,
      description: "x",
      amount: "1",
      currency: "USD",
      splitMode: "EQUAL",
      payers: [{ personId: malloryMe.id, amount: "1" }],
      splits: [{ personId: malloryMe.id, amount: "1" }],
    },
  });
  check(
    "C2: re-using another person's expense id is refused without disclosing it",
    hijack.status === 409 && !JSON.stringify(hijack.body).includes(secretWord),
    `${hijack.status} ${JSON.stringify(hijack.body)}`,
  );

  const alicePayment = (
    await alice.call("/api/settlements", {
      method: "POST",
      body: { groupId: flat.id, fromPersonId: samId, toPersonId: aliceMe.id, amount: "100", currency: "USD", note: `private-${tag}` },
    })
  ).body.settlement;
  const paymentHijack = await mallory.call("/api/settlements", {
    method: "POST",
    allowError: true,
    body: { id: alicePayment.id, groupId: malloryGroup.id, fromPersonId: malloryMe.id, toPersonId: malloryMe.id, amount: "1", currency: "USD" },
  });
  check(
    "C2: re-using another person's payment id discloses nothing",
    paymentHijack.status >= 400 && !JSON.stringify(paymentHijack.body).includes(`private-${tag}`),
    `${paymentHijack.status} ${JSON.stringify(paymentHijack.body)}`,
  );

  // C4 - switching the link off really closes the group.
  const stranger = makeClient();
  const preview = (await stranger.call(`/api/invite/${flatDetail.inviteCode}`)).body;
  const previewGhost = preview.group.unclaimedMembers[0].id;
  await alice.call(`/api/groups/${flat.id}/invite`, { method: "POST", body: { action: "disable" } });
  await stranger.call("/api/identity", { method: "POST", body: { displayName: "Totally Sam", claimGhostId: previewGhost } });
  const strangerAccess = await stranger.call(`/api/groups/${flat.id}`, { allowError: true });
  check("C4: a placeholder id is not a way into a group", strangerAccess.status === 403, String(strangerAccess.status));
  const strangerJoin = await stranger.call(`/api/invite/${flatDetail.inviteCode}/join`, {
    method: "POST",
    allowError: true,
    body: { claimPersonId: previewGhost },
  });
  check("C4: a switched-off link cannot be redeemed", strangerJoin.status === 404, String(strangerJoin.status));

  // m1 - only the owner can switch the link back on.
  const malloryEnable = await mallory.call(`/api/groups/${flat.id}/invite`, { method: "POST", allowError: true, body: { action: "enable" } });
  check("m1: a non-member cannot touch the invite link", malloryEnable.status === 403, String(malloryEnable.status));

  // C5 - a recurrence must be in its group's currency.
  const recurrenceBody = (overrides) => ({
    groupId: flat.id,
    description: "Storage",
    amount: "10000",
    currency: "USD",
    payers: [{ personId: aliceMe.id, amount: "10000" }],
    splits: [{ personId: aliceMe.id, amount: "5000" }, { personId: samId, amount: "5000" }],
    frequency: "MONTHLY",
    startDate: new Date(Date.now() + 86_400_000).toISOString(),
    ...overrides,
  });
  const yen = await alice.call("/api/recurrences", { method: "POST", allowError: true, body: recurrenceBody({ currency: "JPY" }) });
  check("C5: a recurrence in another currency is refused", yen.status === 422, `${yen.status} ${JSON.stringify(yen.body)}`);

  // C6 - no back-dated floods.
  const ancient = await alice.call("/api/recurrences", {
    method: "POST",
    allowError: true,
    body: recurrenceBody({ frequency: "DAILY", startDate: "2000-01-01T00:00:00Z" }),
  });
  check("C6: a recurrence cannot start decades ago", ancient.status === 422, String(ancient.status));
  const backlog = await alice.call("/api/recurrences", {
    method: "POST",
    allowError: true,
    body: recurrenceBody({ frequency: "DAILY", startDate: new Date(Date.now() - 200 * 86_400_000).toISOString() }),
  });
  check("C6: a recurrence cannot post hundreds of expenses at once", backlog.status === 422, String(backlog.status));
  const created = (await alice.call("/api/recurrences", { method: "POST", body: recurrenceBody({ timeZone: "Asia/Kolkata" }) })).body.recurrence;
  const reschedule = await alice.call(`/api/recurrences/${created.id}`, {
    method: "PATCH",
    allowError: true,
    body: { nextRunAt: "2001-01-01T00:00:00Z" },
  });
  check("C6: a recurrence cannot be rescheduled into the past", reschedule.status === 422, String(reschedule.status));
  check("M8: the creator's time zone is kept", created.timeZone === "Asia/Kolkata", created.timeZone);
  const malloryRun = (await mallory.call("/api/recurrences/run", { method: "POST" })).body;
  check("C6: a person's run only covers their own recurrences", malloryRun.scope === "mine", JSON.stringify(malloryRun));

  // C9 - request bodies are capped.
  const huge = await fetch(`${BASE}/api/identity`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "198.18.99.1" },
    body: JSON.stringify({ displayName: "x", pad: "a".repeat(300 * 1024) }),
  });
  check("C9: an oversized body is refused", huge.status === 413, String(huge.status));

  // C3 - the limiter keys on the address the proxy saw, not one the client chose.
  let limitedAt = null;
  for (let i = 0; i < 30 && limitedAt === null; i++) {
    const response = await fetch(`${BASE}/api/invite/wrong-guess-${tag}-${i}`, {
      // The client forges the left-hand entry; the proxy appends the real one.
      headers: { "X-Forwarded-For": `203.0.113.${i}, 198.18.42.42` },
    });
    if (response.status === 429) limitedAt = i + 1;
  }
  check("C3: forging X-Forwarded-For does not reset the limit", limitedAt !== null && limitedAt <= 21, `limited at ${limitedAt}`);

  // M1 - account creation is limited per address.
  let signUpLimited = false;
  for (let i = 0; i < 12 && !signUpLimited; i++) {
    const response = await fetch(`${BASE}/api/identity`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": `198.18.77.${tag.length}` },
      body: JSON.stringify({ displayName: `Bot ${i}` }),
    });
    if (response.status === 429) signUpLimited = true;
  }
  check("M1: one address cannot create accounts without limit", signUpLimited);

  // N2, N4, N5 - malformed expenses are 422s, not 500s or silent junk.
  const base = {
    groupId: flat.id,
    description: "Probe",
    amount: "1000",
    currency: "USD",
    splitMode: "EXACT",
    payers: [{ personId: aliceMe.id, amount: "1000" }],
    splits: [{ personId: aliceMe.id, amount: "1000" }],
  };
  const twicePaid = await alice.call("/api/expenses", {
    method: "POST",
    allowError: true,
    body: { ...base, payers: [{ personId: aliceMe.id, amount: "500" }, { personId: aliceMe.id, amount: "500" }] },
  });
  check("N2: the same payer twice is a 422, not a 500", twicePaid.status === 422, String(twicePaid.status));
  const fakeCurrency = await alice.call("/api/expenses", { method: "POST", allowError: true, body: { ...base, currency: "ZZZ" } });
  check("N4: a made-up currency is refused", fakeCurrency.status === 422, String(fakeCurrency.status));
  const oldDate = await alice.call("/api/expenses", { method: "POST", allowError: true, body: { ...base, date: "1899-01-01T00:00:00Z" } });
  check("N5: an absurd date is refused", oldDate.status === 422, String(oldDate.status));
  const upsideDown = await alice.call("/api/expenses", {
    method: "POST",
    allowError: true,
    body: { ...base, currency: "INR", exchangeRate: "0" },
  });
  check("M12: a zero exchange rate is refused", upsideDown.status === 422, String(upsideDown.status));

  // m6 - a file has to be what it says it is.
  const disguised = await alice.call("/api/expenses", {
    method: "POST",
    allowError: true,
    body: {
      ...base,
      attachments: [
        {
          filename: "receipt.png",
          mimeType: "image/png",
          dataUrl: `data:image/png;base64,${Buffer.from("<html><script>alert(1)</script></html>").toString("base64")}`,
        },
      ],
    },
  });
  check("m6: an HTML page labelled as a PNG is refused", disguised.status === 422, String(disguised.status));

  // M2 - a bystander cannot record more than is owed between two others.
  await alice.call(`/api/groups/${flat.id}/invite`, { method: "POST", body: { action: "enable" } });
  flatDetail = (await alice.call(`/api/groups/${flat.id}`)).body.group;
  await mallory.call(`/api/invite/${flatDetail.inviteCode}/join`, { method: "POST", body: {} });
  const forged = await mallory.call("/api/settlements", {
    method: "POST",
    allowError: true,
    body: { groupId: flat.id, fromPersonId: samId, toPersonId: aliceMe.id, amount: "100000000", currency: "USD" },
  });
  check("M2: a member cannot record a fake payment between two others", forged.status === 422, `${forged.status} ${JSON.stringify(forged.body)}`);

  // M3 - a placeholder cannot be handed to somebody outside its groups.
  const outsiderPerson = makeClient();
  const outsiderMe = (await outsiderPerson.call("/api/identity", { method: "POST", body: { displayName: "Bystander" } })).body.me;
  await alice.call(`/api/invite/${outsiderMe.inviteCode}/join`, { method: "POST", body: {} });
  const pushed = await alice.call(`/api/people/${samId}/merge`, {
    method: "POST",
    allowError: true,
    body: { intoPersonId: outsiderMe.id },
  });
  check("M3: a placeholder's debts cannot be pushed onto somebody outside the group", pushed.status === 403, String(pushed.status));

  // Idempotent deletes, so an offline replay is not parked as a failure.
  const scratch = (await alice.call("/api/expenses", { method: "POST", body: base })).body.expense;
  const firstDelete = await alice.call(`/api/expenses/${scratch.id}`, { method: "DELETE", allowError: true });
  const secondDelete = await alice.call(`/api/expenses/${scratch.id}`, { method: "DELETE", allowError: true });
  check("deleting an expense twice is a success", firstDelete.status === 200 && secondDelete.status === 200, `${firstDelete.status}/${secondDelete.status}`);

  // M16 - accounts can be deleted, but not to escape a debt, and only by
  // whoever holds the passkey or recovery key (ASVS 3.6).
  const canDelete = await mallory.call("/api/identity/account", { allowError: true });
  check("M16: the delete panel can ask whether the account can go", canDelete.status === 200 && canDelete.body.canDelete === true, JSON.stringify(canDelete.body));
  const noProof = await mallory.call("/api/identity/account", { method: "DELETE", allowError: true });
  const wrongKey = await mallory.call("/api/identity/account", { method: "DELETE", body: { recoveryKey: "dvy_not-the-key" }, allowError: true });
  const othersKey = await mallory.call("/api/identity/account", { method: "DELETE", body: { recoveryKey: aliceSignUp.recoveryKey }, allowError: true });
  check(
    "ASVS 3.6: deleting an account needs its own passkey or recovery key",
    noProof.status === 403 && wrongKey.status === 422 && othersKey.status === 422,
    `${noProof.status}, ${wrongKey.status}, ${othersKey.status}`,
  );
  const mallorySettled = await mallory.call("/api/identity/account", { method: "DELETE", body: { recoveryKey: mallorySignUp.recoveryKey }, allowError: true });
  check("M16: an account with nothing owed can be deleted", mallorySettled.status === 200, `${mallorySettled.status} ${JSON.stringify(mallorySettled.body)}`);
  const gone = await mallory.call("/api/identity", { allowError: true });
  check("M16: a deleted account is signed out everywhere", gone.status === 401, String(gone.status));
  const aliceWithDebts = await alice.call("/api/identity/account", { method: "DELETE", body: { recoveryKey: aliceSignUp.recoveryKey }, allowError: true });
  const aliceCanDelete = (await alice.call("/api/identity/account")).body;
  check("M16: an account with open balances cannot be deleted", aliceWithDebts.status === 422 && aliceCanDelete.canDelete === false, `${aliceWithDebts.status} ${JSON.stringify(aliceCanDelete)}`);

  // Removing a placeholder whose only expense is in the bin keeps their
  // share, so restoring the expense still adds up.
  const binTrip = (await alice.call("/api/groups", { method: "POST", body: { name: "Bin trip", currency: "EUR", placeholderNames: ["Pip"] } })).body.group;
  const pipId = (await alice.call(`/api/groups/${binTrip.id}`)).body.group.members.find((m) => m.displayName === "Pip").id;
  const binned = (
    await alice.call("/api/expenses", {
      method: "POST",
      body: {
        groupId: binTrip.id, description: "Ferry", amount: "1000", currency: "EUR", splitMode: "EQUAL",
        payers: [{ personId: aliceMe.id, amount: "1000" }],
        splits: [{ personId: aliceMe.id, amount: "500" }, { personId: pipId, amount: "500" }],
      },
    })
  ).body.expense;
  await alice.call(`/api/expenses/${binned.id}`, { method: "DELETE" });
  const pipRemoved = await alice.call(`/api/groups/${binTrip.id}/members/${pipId}`, { method: "DELETE", allowError: true });
  await alice.call(`/api/expenses/${binned.id}/restore`, { method: "POST" });
  const restoredFerry = (await alice.call(`/api/expenses/${binned.id}`)).body.expense;
  const ferryShares = restoredFerry.splits.reduce((total, s) => total + BigInt(s.amount), 0n);
  check(
    "a placeholder removed while their expense was binned keeps their share",
    pipRemoved.status === 200 && ferryShares === 1000n,
    `remove ${pipRemoved.status}, shares add up to ${ferryShares} of 1000`,
  );
  const binBalances = (await alice.call(`/api/groups/${binTrip.id}`)).body.group.balances.net;
  check("restoring it brings back what they owe", binBalances[pipId] === "-500", JSON.stringify(binBalances));

  // The same for a payment: a placeholder whose only history is a binned
  // payment is kept, and restoring the payment brings them back.
  const payTrip = (await alice.call("/api/groups", { method: "POST", body: { name: "Bin pay", currency: "EUR", placeholderNames: ["Rue"] } })).body.group;
  const rueId = (await alice.call(`/api/groups/${payTrip.id}`)).body.group.members.find((m) => m.displayName === "Rue").id;
  const ruePaid = (await alice.call("/api/settlements", { method: "POST", body: { groupId: payTrip.id, fromPersonId: rueId, toPersonId: aliceMe.id, amount: "300", currency: "EUR" } })).body.settlement;
  await alice.call(`/api/settlements/${ruePaid.id}`, { method: "DELETE" });
  const rueRemoved = await alice.call(`/api/groups/${payTrip.id}/members/${rueId}`, { method: "DELETE", allowError: true });
  const rueBack = await alice.call(`/api/settlements/${ruePaid.id}/restore`, { method: "POST", allowError: true });
  const payBalances = (await alice.call(`/api/groups/${payTrip.id}`)).body.group.balances.net;
  check(
    "restoring a binned payment brings back the placeholder it was from",
    rueRemoved.status === 200 && rueBack.status === 200 && payBalances[rueId] === "300",
    `remove ${rueRemoved.status}, restore ${rueBack.status}, ${JSON.stringify(payBalances)}`,
  );

  // One person, two devices: a phone's edit queued offline, built on an old
  // version, must not undo what the laptop saved since. Its own queue of
  // edits still goes through.
  const link = (await alice.call("/api/identity/link", { method: "POST" })).body;
  const alicePhone = makeClient();
  await alicePhone.call(`/api/identity/link/${encodeURIComponent(link.code)}/claim`, { method: "POST" });
  const twoDevices = (amount, description, expectedUpdatedAt) => ({
    groupId: binTrip.id, description, amount: String(amount), currency: "EUR", splitMode: "EQUAL",
    payers: [{ personId: aliceMe.id, amount: String(amount) }],
    splits: [{ personId: aliceMe.id, amount: String(amount / 2) }, { personId: pipId, amount: String(amount / 2) }],
    ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}),
  });
  const shared = (await alice.call("/api/expenses", { method: "POST", body: twoDevices(3000, "Two devices") })).body.expense;
  await alice.call(`/api/expenses/${shared.id}`, { method: "PATCH", body: twoDevices(4000, "Two devices", shared.updatedAt) });
  const stale = await alicePhone.call(`/api/expenses/${shared.id}`, { method: "PATCH", body: twoDevices(3000, "Renamed on the phone", shared.updatedAt), allowError: true });
  const kept = (await alice.call(`/api/expenses/${shared.id}`)).body.expense;
  check(
    "an older edit from the same person's other device is refused, not saved over",
    stale.status === 409 && kept.amount === "4000",
    `${stale.status}, amount ${kept.amount}`,
  );
  const firstQueued = await alicePhone.call(`/api/expenses/${shared.id}`, { method: "PATCH", body: twoDevices(4000, "Phone fix 1", kept.updatedAt), allowError: true });
  const secondQueued = await alicePhone.call(`/api/expenses/${shared.id}`, { method: "PATCH", body: twoDevices(5000, "Phone fix 2", kept.updatedAt), allowError: true });
  check(
    "one device's own queued edits still follow each other",
    firstQueued.status === 200 && secondQueued.status === 200 && secondQueued.body.expense.amount === "5000",
    `${firstQueued.status}, ${secondQueued.status}`,
  );

  // O3 - crashes on phones reach the server. Signed out, so these can't set
  // off the health check's alarm below.
  const crash = (body) =>
    fetch(`${BASE}/api/client-errors`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "198.18.61.1" },
      body: JSON.stringify(body),
    });
  const reported = await crash({ kind: "error", message: "smoke crash", path: "/groups/x?secret=1", build: "smoke" });
  const malformed = await crash({ kind: "nope", message: "x", path: "/" });
  check("O3: a crash on a phone is accepted, a malformed report is not", reported.status === 204 && malformed.status === 422, `${reported.status}, ${malformed.status}`);

  // M14, M13 - health and security headers.
  const health = await fetch(`${BASE}/api/health`);
  check("M14: the health check answers", health.status === 200, String(health.status));
  const page = await fetch(`${BASE}/offline`);
  const csp = page.headers.get("content-security-policy") ?? "";
  check("M13: pages carry a Content-Security-Policy with a nonce", /script-src[^;]*'nonce-/.test(csp), csp);
  check("M13: pages refuse to be framed", (page.headers.get("x-frame-options") ?? "") === "DENY");
}

main().catch((error) => {
  console.error("\nSmoke test crashed:", error.message);
  process.exit(1);
});
