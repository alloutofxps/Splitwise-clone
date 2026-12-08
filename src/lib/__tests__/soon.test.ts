import { describe, expect, it } from "vitest";
import { soonTime } from "../soon";

describe("soonTime", () => {
  const now = new Date(2026, 11, 8, 23, 30);
  const said = (...time: [number, number, number]) => soonTime(new Date(2026, 11, ...time).toISOString(), now);

  it("names the day only when it isn't today", () => {
    const time = said(8, 23, 45);
    expect(time).toMatch(/45/);
    expect(time).not.toMatch(/tomorrow| on /);
    // Half an hour away, and still tomorrow.
    expect(said(9, 0, 5)).toMatch(/05.* tomorrow$/);
    expect(said(10, 0, 5)).toMatch(/05.* on \S+$/);
  });

  it("keeps the time on one line", () => {
    expect(said(8, 23, 45)).not.toContain(" ");
  });
});
