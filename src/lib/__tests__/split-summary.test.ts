import { describe, expect, it } from "vitest";
import { payerSummary, splitSummary, standingLine, standingWords, standings } from "../split-summary";
import type { SplitMode, SplitParticipant } from "../split";

const names: Record<string, string> = { me: "You", sam: "Sam", leo: "Leo", ana: "Ana" };
const nameOf = (id: string) => names[id];
const four = ["me", "sam", "leo", "ana"];

function summary(
  mode: SplitMode,
  participants: SplitParticipant[],
  splits: { personId: string; amount: bigint; included: boolean }[] = [],
  itemCount = 0,
) {
  return splitSummary({ mode, participants, splits, itemCount, nameOf, currency: "EUR" });
}

describe("payerSummary", () => {
  it("names one payer", () => {
    expect(payerSummary([{ personId: "me", amount: 12000n }], nameOf, "EUR")).toBe("You");
    expect(payerSummary([{ personId: "sam", amount: 12000n }], nameOf, "EUR")).toBe("Sam");
  });

  it("says how much each of several payers put in", () => {
    expect(
      payerSummary(
        [
          { personId: "me", amount: 8000n },
          { personId: "sam", amount: 4000n },
        ],
        nameOf,
        "EUR",
      ),
    ).toBe("You €80.00, Sam €40.00");
  });

  it("says when nobody is picked", () => {
    expect(payerSummary([], nameOf, "EUR")).toBe("Nobody yet");
  });
});

describe("splitSummary", () => {
  it("counts everyone in an equal split", () => {
    expect(summary("EQUAL", four.map((personId) => ({ personId, included: true })))).toBe("Equally, 4 people");
  });

  it("says when someone is left out", () => {
    expect(
      summary("EQUAL", four.map((personId) => ({ personId, included: personId !== "ana" }))),
    ).toBe("Equally, 3 of 4 people");
  });

  it("names the one person it's all on", () => {
    expect(summary("EQUAL", four.map((personId) => ({ personId, included: personId === "sam" })))).toBe(
      "Just Sam",
    );
  });

  it("collapses the usual share into 'others'", () => {
    expect(
      summary(
        "SHARES",
        four.map((personId) => ({ personId, weight: personId === "me" ? 2 : 1 })),
      ),
    ).toBe("By shares: You 2, others 1");
  });

  it("says 'each' when every share is the same", () => {
    expect(summary("SHARES", four.map((personId) => ({ personId, weight: 1 })))).toBe("By shares: 1 each");
  });

  it("names everyone in it when someone has no share, rather than saying 'others'", () => {
    expect(
      summary("SHARES", [
        { personId: "me", weight: 2 },
        { personId: "sam", weight: 1 },
        { personId: "leo", weight: 1 },
        { personId: "ana", weight: 0 },
      ]),
    ).toBe("By shares: You 2, Sam 1, Leo 1");
  });

  it("lists exact amounts", () => {
    expect(
      summary(
        "EXACT",
        ["me", "sam", "leo"].map((personId) => ({ personId })),
        [
          { personId: "me", amount: 5000n, included: true },
          { personId: "sam", amount: 4000n, included: true },
          { personId: "leo", amount: 3000n, included: true },
        ],
      ),
    ).toBe("Exactly: You €50.00, Sam €40.00, Leo €30.00");
  });

  it("shows percents without trailing zeros", () => {
    expect(
      summary("PERCENT", [
        { personId: "me", percent: 50 },
        { personId: "sam", percent: 25 },
        { personId: "leo", percent: 25 },
      ]),
    ).toBe("By percent: You 50%, others 25%");
    expect(
      summary("PERCENT", ["me", "sam", "leo"].map((personId) => ({ personId, percent: 33.333 }))),
    ).toBe("By percent: 33.33% each");
  });

  it("names whoever had extras", () => {
    expect(
      summary("ADJUSTMENT", [
        { personId: "me", adjustment: 0n },
        { personId: "sam", adjustment: 1000n },
      ]),
    ).toBe("Equally plus extras: Sam +€10.00");
    expect(summary("ADJUSTMENT", [{ personId: "me" }, { personId: "sam" }])).toBe(
      "Equally plus extras, 2 people",
    );
  });

  it("counts receipt items", () => {
    expect(summary("ITEMIZED", [{ personId: "me" }], [], 3)).toBe("By item: 3 items");
    expect(summary("ITEMIZED", [{ personId: "me" }], [], 1)).toBe("By item: 1 item");
  });

  it("falls back to a count before there are numbers", () => {
    expect(summary("EXACT", ["me", "sam"].map((personId) => ({ personId })))).toBe("Exactly, 2 people");
  });
});

describe("standings", () => {
  const equal = (amount: bigint) => four.map((personId) => ({ personId, amount, included: true }));

  it("works out what each person paid, owes and gets back", () => {
    expect(standings([{ personId: "me", amount: 12000n }], equal(3000n))).toEqual([
      { personId: "me", paid: 12000n, share: 3000n, net: 9000n },
      { personId: "sam", paid: 0n, share: 3000n, net: -3000n },
      { personId: "leo", paid: 0n, share: 3000n, net: -3000n },
      { personId: "ana", paid: 0n, share: 3000n, net: -3000n },
    ]);
  });

  it("includes someone who paid but isn't in the split", () => {
    const list = standings(
      [{ personId: "ana", amount: 12000n }],
      [
        { personId: "me", amount: 6000n, included: true },
        { personId: "sam", amount: 6000n, included: true },
        { personId: "ana", amount: 0n, included: false },
      ],
    );
    expect(list.map((s) => [s.personId, s.net])).toEqual([
      ["ana", 12000n],
      ["me", -6000n],
      ["sam", -6000n],
    ]);
  });
});

describe("standingWords", () => {
  it("speaks to you and about others", () => {
    expect(standingWords(3200n, true, "EUR")).toBe("get back €32.00");
    expect(standingWords(3200n, false, "EUR")).toBe("gets back €32.00");
    expect(standingWords(-2400n, true, "EUR")).toBe("owe €24.00");
    expect(standingWords(-2400n, false, "EUR")).toBe("owes €24.00");
    expect(standingWords(0n, false, "EUR")).toBe("even");
  });
});

describe("standingLine", () => {
  const line = (payers: { personId: string; amount: bigint }[], splits: { personId: string; amount: bigint; included: boolean }[]) =>
    standingLine(standings(payers, splits), "me", nameOf, "EUR");
  const equal = (amount: bigint) => four.map((personId) => ({ personId, amount, included: true }));

  it("sums up an equal split you paid", () => {
    expect(line([{ personId: "me", amount: 12000n }], equal(3000n))).toBe(
      "You get back €90.00 · 3 people owe €30.00 each",
    );
  });

  it("names a single other person", () => {
    expect(
      line(
        [{ personId: "sam", amount: 12000n }],
        [
          { personId: "me", amount: 6000n, included: true },
          { personId: "sam", amount: 6000n, included: true },
        ],
      ),
    ).toBe("You owe €60.00 · Sam gets back €60.00");
  });

  it("gives a total when people owe different amounts", () => {
    expect(
      line(
        [{ personId: "me", amount: 12000n }],
        [
          { personId: "me", amount: 6000n, included: true },
          { personId: "sam", amount: 3000n, included: true },
          { personId: "leo", amount: 2000n, included: true },
          { personId: "ana", amount: 1000n, included: true },
        ],
      ),
    ).toBe("You get back €60.00 · 3 people owe €60.00 in all");
  });

  it("leaves you out when you're not in it", () => {
    expect(
      line(
        [{ personId: "sam", amount: 4000n }],
        [
          { personId: "sam", amount: 2000n, included: true },
          { personId: "leo", amount: 2000n, included: true },
        ],
      ),
    ).toBe("Sam gets back €20.00 · Leo owes €20.00");
  });

  it("says when everyone is even", () => {
    expect(line([{ personId: "me", amount: 1000n }], [{ personId: "me", amount: 1000n, included: true }])).toBe(
      "Everyone's even",
    );
  });
});
