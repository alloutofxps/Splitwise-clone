import { describe, expect, it } from "vitest";
import { closeAction, sameMoney } from "@/lib/panel-close";

/**
 * Closing "Who paid?" or "How does it split?" without pressing Done.
 *
 * These used to throw the changes away silently, so the expense was saved
 * with the old split. The rule now: keep what adds up, ask about what
 * doesn't, and don't make a fuss when nothing was changed.
 */
describe("closeAction", () => {
  it("keeps an edit that adds up", () => {
    expect(closeAction({ edited: true, valid: true, differs: true })).toBe("keep");
  });

  it("keeps a new split type picked without typing anything", () => {
    // Opened on "Exactly" with custom amounts, tapped "Equally", closed.
    expect(closeAction({ edited: false, valid: true, differs: true })).toBe("keep");
  });

  it("just closes when only another tab was looked at", () => {
    // "Shares" with one share each divides the money the same way.
    expect(closeAction({ edited: false, valid: true, differs: false })).toBe("close");
  });

  it("asks before throwing away an edit that doesn't add up", () => {
    expect(closeAction({ edited: true, valid: false, differs: false })).toBe("ask");
  });

  it("doesn't ask when the person didn't cause the gap", () => {
    // Three people on the Percent tab show 33.3% each: 0.1% left, untouched.
    expect(closeAction({ edited: false, valid: false, differs: false })).toBe("close");
  });
});

describe("sameMoney", () => {
  it("ignores order", () => {
    expect(
      sameMoney(
        [{ personId: "a", amount: 40n }, { personId: "b", amount: 80n }],
        [{ personId: "b", amount: 80n }, { personId: "a", amount: 40n }],
      ),
    ).toBe(true);
  });

  it("notices a different amount", () => {
    expect(sameMoney([{ personId: "a", amount: 40n }], [{ personId: "a", amount: 41n }])).toBe(false);
  });

  it("notices someone taken out of the split", () => {
    expect(
      sameMoney(
        [{ personId: "a", amount: 60n }, { personId: "b", amount: 60n }],
        [{ personId: "a", amount: 120n }, { personId: "b", amount: 0n, included: false }],
      ),
    ).toBe(false);
  });

  it("treats someone left out the same as someone not listed", () => {
    expect(
      sameMoney(
        [{ personId: "a", amount: 120n }, { personId: "b", amount: 0n, included: false }],
        [{ personId: "a", amount: 120n }],
      ),
    ).toBe(true);
  });
});
