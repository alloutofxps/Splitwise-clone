import { describe, expect, it } from "vitest";
import { moveStake, stakeFor, stakes } from "@/server/stakes";
import { activityDto } from "@/server/read";

/**
 * Activity's "you owe €21" and "you get back €20". Each entry keeps everyone's
 * stake as it was when it was written; the feed sends each person only their
 * own. Entries saved before that get a figure from the expense, but only while
 * it still says what the entry says.
 */

// Ana paid €60 for three; each owes €20.
const DINNER = {
  payers: [{ personId: "ana", amount: 6000n }],
  splits: [
    { personId: "ana", amount: 2000n },
    { personId: "ben", amount: 2000n },
    { personId: "cy", amount: 2000n },
  ],
};

describe("stakes", () => {
  it("is what each person paid minus their share", () => {
    expect(stakeFor(DINNER, "ana")).toBe(4000n);
    expect(stakeFor(DINNER, "ben")).toBe(-2000n);
    expect(stakeFor(DINNER, "nobody")).toBe(0n);
  });

  it("adds up several payers and leaves out people it didn't touch", () => {
    const expense = {
      payers: [
        { personId: "ana", amount: 3000n },
        { personId: "ben", amount: 3000n },
      ],
      splits: [
        { personId: "ana", amount: 3000n },
        { personId: "ben", amount: 1000n },
        { personId: "cy", amount: 2000n },
      ],
    };
    expect(stakes(expense)).toEqual({ ben: "2000", cy: "-2000" });
  });

  it("always adds up to nothing across everyone", () => {
    const all = Object.values(stakes(DINNER)).reduce((sum, v) => sum + BigInt(v), 0n);
    expect(all).toBe(0n);
  });
});

describe("moveStake", () => {
  it("leaves stakes that never named the placeholder alone", () => {
    expect(moveStake({ ana: "4000" }, "ghost", "ana")).toBeNull();
  });

  it("files the placeholder's stake under the real person", () => {
    expect(moveStake({ ana: "4000", ghost: "-2000" }, "ghost", "ben")).toEqual({
      ana: "4000",
      ben: "-2000",
    });
  });

  it("adds the two when both were on it, and drops a stake that comes to nothing", () => {
    expect(moveStake({ ben: "-2000", ghost: "-1000" }, "ghost", "ben")).toEqual({ ben: "-3000" });
    expect(moveStake({ ben: "2000", ghost: "-2000" }, "ghost", "ben")).toEqual({});
  });
});

describe("the feed's figure", () => {
  const entry = (data: Record<string, unknown>, expense?: Record<string, unknown> | null) =>
    activityDto(
      {
        id: "act_1",
        groupId: "grp_1",
        type: "expense.created",
        actorPersonId: "ana",
        expenseId: "exp_1",
        settlementId: null,
        data: JSON.stringify(data),
        createdAt: new Date("2026-10-15T12:00:00Z"),
        expense: expense === undefined ? null : (expense as never),
      },
      null,
      { id: "ben", activitySeenAt: null },
    );
  const quoted = { description: "Dinner", amount: "6000", currency: "EUR" };
  const live = { deletedAt: null, groupId: "grp_1", amount: 6000n, currency: "EUR", ...DINNER };

  it("sends the viewer their own saved figure and nobody else's", () => {
    const dto = entry({ ...quoted, nets: { ana: "4000", ben: "-2000", cy: "-2000" } });
    expect(dto.data.yourNet).toBe("-2000");
    expect(dto.data.nets).toBeUndefined();
    expect(JSON.stringify(dto)).not.toContain("4000");
  });

  it("sends no figure to someone the entry didn't touch", () => {
    const dto = entry({ ...quoted, nets: { ana: "4000", cy: "-4000" } });
    expect(dto.data.yourNet).toBeUndefined();
  });

  it("keeps the saved figure even after the expense changes", () => {
    const dto = entry({ ...quoted, nets: { ana: "4000", ben: "-2000", cy: "-2000" } }, {
      ...live,
      amount: 9000n,
    });
    expect(dto.data.yourNet).toBe("-2000");
  });

  it("works out an older entry's figure while the expense still matches it", () => {
    expect(entry(quoted, live).data.yourNet).toBe("-2000");
  });

  it("gives an older entry no figure once the expense no longer matches it", () => {
    expect(entry(quoted, { ...live, amount: 9000n }).data.yourNet).toBeUndefined();
    expect(entry(quoted, { ...live, currency: "GBP" }).data.yourNet).toBeUndefined();
    expect(entry(quoted, { ...live, deletedAt: new Date() }).data.yourNet).toBeUndefined();
    expect(entry(quoted, null).data.yourNet).toBeUndefined();
  });

  it("gives no figure to an entry that quotes no amount", () => {
    expect(entry({ description: "Dinner", changes: ["removed a receipt"] }, live).data.yourNet).toBeUndefined();
  });
});
