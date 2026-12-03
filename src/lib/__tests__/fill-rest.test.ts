import { describe, expect, it } from "vitest";
import { fillLastAmount, fillLastPercent, spreadRest, startingPercents } from "../fill-rest";
import { resolveSplit } from "../split";

describe("filling in the last number", () => {
  it("gives the one person not typed what's left", () => {
    const entries = [
      { personId: "a", amount: 5000n },
      { personId: "b", amount: 3000n },
      { personId: "c", amount: 3000n },
      { personId: "d", amount: 3000n },
    ];
    // Two typed, two not: nothing is guessed yet.
    expect(fillLastAmount(entries, new Set(["a", "b"]), 12000n)).toBe(entries);
    // Three typed: the fourth gets the rest.
    const filled = fillLastAmount(entries, new Set(["a", "b", "c"]), 12000n);
    expect(filled.map((entry) => entry.amount)).toEqual([5000n, 3000n, 3000n, 1000n]);
  });

  it("never touches a typed number, and gives nothing when it's already over", () => {
    const entries = [
      { personId: "a", amount: 8000n },
      { personId: "b", amount: 6000n },
      { personId: "c", amount: 4000n },
    ];
    const filled = fillLastAmount(entries, new Set(["a", "b"]), 12000n);
    expect(filled.map((entry) => entry.amount)).toEqual([8000n, 6000n, 0n]);
    // Everyone typed: left exactly as typed, for the panel to say what's wrong.
    expect(fillLastAmount(entries, new Set(["a", "b", "c"]), 12000n)).toBe(entries);
  });

  it("leaves out anyone unticked", () => {
    const entries = [
      { personId: "a", amount: 5000n },
      { personId: "b", amount: 4000n, included: false },
      { personId: "c", amount: 4000n },
    ];
    const filled = fillLastAmount(entries, new Set(["a"]), 12000n);
    expect(filled.map((entry) => entry.amount)).toEqual([5000n, 4000n, 7000n]);
  });

  it("does the same for percents, to two decimals", () => {
    const entries = [
      { personId: "a", percent: 33.3 },
      { personId: "b", percent: 33.3 },
      { personId: "c", percent: 33.3 },
    ];
    const filled = fillLastPercent(entries, new Set(["a", "b"]));
    expect(filled.map((entry) => entry.percent)).toEqual([33.3, 33.3, 33.4]);
    const over = fillLastPercent([{ personId: "a", percent: 120 }, { personId: "b", percent: 10 }], new Set(["a"]));
    expect(over[1].percent).toBe(0);
  });
});

describe("picking payers", () => {
  it("splits what the typed amounts leave between the others", () => {
    const payers = [
      { personId: "a", amount: 8000n },
      { personId: "b", amount: 0n },
      { personId: "c", amount: 0n },
    ];
    expect(spreadRest(payers, new Set(["a"]), 12000n).map((payer) => payer.amount)).toEqual([8000n, 2000n, 2000n]);
    // Nothing typed: the total, shared evenly.
    expect(spreadRest(payers, new Set(), 12000n).map((payer) => payer.amount)).toEqual([4000n, 4000n, 4000n]);
    // Already over: the others start at nothing.
    expect(spreadRest(payers, new Set(["a"]), 6000n).map((payer) => payer.amount)).toEqual([8000n, 0n, 0n]);
  });
});

describe("starting percents", () => {
  it("make 100%, never 99.9%, and give back the same money", () => {
    const three = startingPercents([4000n, 4000n, 4000n], 12000n, [true, true, true]);
    expect(three.reduce((sum, percent) => sum + percent, 0)).toBeCloseTo(100, 10);
    // Back through the percent split: €40.00 each, not €40.01 and €39.99.
    const back = resolveSplit({ mode: "PERCENT", total: 12000n, participants: three.map((percent, index) => ({ personId: String(index), percent })) });
    expect(back.errors).toEqual([]);
    expect(back.splits.map((split) => split.amount)).toEqual([4000n, 4000n, 4000n]);
    const uneven = startingPercents([4001n, 4000n, 3999n], 12000n, [true, true, true]);
    const unevenBack = resolveSplit({ mode: "PERCENT", total: 12000n, participants: uneven.map((percent, index) => ({ personId: String(index), percent })) });
    expect(unevenBack.splits.map((split) => split.amount)).toEqual([4001n, 4000n, 3999n]);
    // Someone left out gets nothing; nothing typed yet shares evenly.
    expect(startingPercents([0n, 0n, 0n], 0n, [true, false, true])).toEqual([50, 0, 50]);
    expect(startingPercents([6000n, 3000n, 3000n], 12000n, [true, true, true])).toEqual([50, 25, 25]);
  });
});
