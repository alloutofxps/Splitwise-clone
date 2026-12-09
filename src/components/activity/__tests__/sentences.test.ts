import { describe, expect, it } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describeActivity } from "../describe";
import type { ActivityDto, PersonDto } from "@/lib/types";

/**
 * Activity's sentences, as a person reads them. Entries keep the words the
 * server stored when they were saved, so old phrasings are read here too.
 */

const entry = (type: string, data: Record<string, unknown>): ActivityDto =>
  ({
    id: "a",
    groupId: "g",
    groupName: "Lisbon",
    groupEmoji: null,
    type,
    actorPersonId: "priya",
    expenseId: "e",
    settlementId: null,
    targetPersonId: null,
    data,
  }) as ActivityDto;

const said = (activity: ActivityDto) => {
  const { sentence } = describeActivity(activity, "Priya", "me", new Map<string, PersonDto>());
  return renderToStaticMarkup(React.createElement(React.Fragment, null, sentence))
    .replace(/<[^>]+>/g, "")
    .replace(/&#x27;|&rsquo;/g, "’")
    .replace(/&quot;/g, '"');
};

describe("an edited expense", () => {
  it("names what changed", () => {
    expect(said(entry("expense.updated", { description: "Dinner", changes: ["changed the amount", "changed the date"] }))).toBe(
      "Priya changed the amount and the date of Dinner",
    );
    expect(said(entry("expense.updated", { description: "Dinner", changes: ["changed how it splits"] }))).toBe(
      "Priya changed the split of Dinner",
    );
  });

  it("calls a rename a change of name, under the new one", () => {
    expect(said(entry("expense.updated", { description: "Lunch", changes: ['renamed it to "Lunch"'] }))).toBe(
      "Priya changed the name of Lunch",
    );
  });

  it("lists three with commas", () => {
    expect(
      said(entry("expense.updated", { description: "Taxi", changes: ['renamed it to "Taxi"', "changed the amount", "changed the date"] })),
    ).toBe("Priya changed the name, the amount and the date of Taxi");
  });

  it("says edited when it doesn't know what changed", () => {
    expect(said(entry("expense.updated", { description: "Dinner" }))).toBe("Priya edited Dinner");
    expect(said(entry("expense.updated", { description: "Dinner", changes: ["did something new"] }))).toBe("Priya edited Dinner");
  });
});

describe("a changed group", () => {
  it("says the group, not it, and leaves the name to the line below", () => {
    expect(said(entry("group.updated", { groupName: "Lisbon", changes: ["archived it"] }))).toBe("Priya archived the group");
    expect(said(entry("group.updated", { groupName: "Lisbon 2", changes: ["renamed it Lisbon 2", "changed the icon"] }))).toBe(
      "Priya renamed the group to Lisbon 2 and changed the icon",
    );
    expect(said(entry("group.updated", { groupName: "Lisbon", changes: ["turned on Simplify debts"] }))).toBe(
      "Priya turned on Simplify debts",
    );
  });

  it("has words when nothing is listed", () => {
    expect(said(entry("group.updated", { groupName: "Lisbon" }))).toBe("Priya changed the group’s settings");
  });
});

describe("other entries", () => {
  it("a repeating expense", () => {
    expect(said(entry("recurrence.fired", { description: "Rent" }))).toBe("Rent was added automatically");
  });

  it("a name moved to a person", () => {
    expect(said(entry("member.merged", { name: "Sam" }))).toBe("Priya moved expenses from another name to Sam");
  });
});
