import { describe, expect, it } from "vitest";
import { payerSummary, splitSummary } from "../split-summary";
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
