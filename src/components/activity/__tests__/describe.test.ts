import { describe, expect, it } from "vitest";
import { activityEffect } from "../describe";
import type { ActivityDto } from "@/lib/types";

const entry = (type: string, yourNet?: string): ActivityDto => ({
  id: "a",
  groupId: "g",
  groupName: "Trip",
  groupEmoji: null,
  type,
  actorPersonId: "p",
  expenseId: "e",
  settlementId: null,
  targetPersonId: null,
  data: { currency: "EUR", amount: "12000", yourNet },
} as ActivityDto);

describe("what an entry did to you", () => {
  it("says get back and owe, the add and saved-expense screens' words", () => {
    expect(activityEffect(entry("expense.created", "2000"))).toEqual({ text: "you get back €20.00", owed: true });
    expect(activityEffect(entry("expense.created", "-3000"))).toEqual({ text: "you owe €30.00", owed: false });
  });

  it("says nothing when it didn't touch you, or the expense is gone", () => {
    expect(activityEffect(entry("expense.created", "0"))).toBeNull();
    expect(activityEffect(entry("expense.created"))).toBeNull();
    expect(activityEffect(entry("expense.deleted", "2000"))).toBeNull();
    expect(activityEffect(entry("settlement.created", "2000"))).toBeNull();
  });
});
