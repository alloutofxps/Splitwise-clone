import { describe, expect, it } from "vitest";
import {
  WHATS_NEW,
  importantUnread,
  unreadItems,
  unreadWhatsNew,
  whatsNewDate,
  whatsNewFor,
  type WhatsNewItem,
} from "@/lib/whats-new";

/**
 * "What's new" (SIGN-IN-PLAN.md section 6): someone new starts with an empty
 * list, and what's been read is read everywhere, by one time on the server.
 */

const items: WhatsNewItem[] = [
  { id: "newer", date: "2026-12-20", title: "Newer", body: "A newer thing." },
  { id: "older", date: "2026-12-07", title: "Older", body: "An older thing." },
];

describe("who sees what", () => {
  it("shows everything that went out after the account was made", () => {
    expect(whatsNewFor("2026-10-01T09:00:00.000Z", items).map((item) => item.id)).toEqual(["newer", "older"]);
  });

  it("starts someone new with an empty list, not a backlog", () => {
    expect(whatsNewFor("2026-12-21T09:00:00.000Z", items)).toEqual([]);
  });

  it("leaves out what went out before the account was made, keeping what came after", () => {
    expect(whatsNewFor("2026-12-10T09:00:00.000Z", items).map((item) => item.id)).toEqual(["newer"]);
  });

  it("counts an account made later on an item's own day as after it", () => {
    expect(whatsNewFor("2026-12-07T09:00:00.000Z", items).map((item) => item.id)).toEqual(["newer"]);
  });
});

describe("what's unread", () => {
  const joined = "2026-10-01T09:00:00.000Z";

  it("is everything they see, until the list is first opened", () => {
    expect(unreadWhatsNew(joined, null, items)).toBe(2);
  });

  it("is nothing once it's been opened after the newest item", () => {
    expect(unreadWhatsNew(joined, "2026-12-20T18:00:00.000Z", items)).toBe(0);
  });

  it("is only what came out since it was last opened", () => {
    expect(unreadWhatsNew(joined, "2026-12-08T18:00:00.000Z", items)).toBe(1);
  });

  it("is nothing for someone new, who has nothing to read", () => {
    expect(unreadWhatsNew("2026-12-21T09:00:00.000Z", null, items)).toBe(0);
  });

  it("lists the unread items themselves, newest first", () => {
    expect(unreadItems(joined, null, items).map((item) => item.id)).toEqual(["newer", "older"]);
    expect(unreadItems(joined, "2026-12-08T18:00:00.000Z", items).map((item) => item.id)).toEqual(["newer"]);
  });
});

describe("what opens by itself", () => {
  const joined = "2026-10-01T09:00:00.000Z";
  const withImportant: WhatsNewItem[] = [
    { id: "newer", date: "2026-12-20", title: "Newer", body: "A newer thing." },
    { id: "older", date: "2026-12-07", title: "Older", body: "An older thing.", important: true },
  ];

  it("is an unread item marked important", () => {
    expect(importantUnread(joined, null, withImportant)).toBe(true);
  });

  it("is nothing once the important item has been read, even with something newer unread", () => {
    expect(importantUnread(joined, "2026-12-08T18:00:00.000Z", withImportant)).toBe(false);
  });

  it("is nothing when nothing unread is important", () => {
    expect(importantUnread(joined, null, items)).toBe(false);
  });

  it("is nothing for someone who joined after it went out", () => {
    expect(importantUnread("2026-12-10T09:00:00.000Z", null, withImportant)).toBe(false);
  });
});

describe("the items themselves", () => {
  it("have ids that are never shared", () => {
    expect(new Set(WHATS_NEW.map((item) => item.id)).size).toBe(WHATS_NEW.length);
  });

  it("are newest first, each with a real date", () => {
    for (const item of WHATS_NEW) expect(Number.isNaN(Date.parse(`${item.date}T00:00:00Z`))).toBe(false);
    const dates = WHATS_NEW.map((item) => item.date);
    expect([...dates].sort().reverse()).toEqual(dates);
  });

  it("say it in a title and one or two sentences", () => {
    for (const item of WHATS_NEW) {
      expect(item.title.length).toBeGreaterThan(0);
      const sentences = item.body.split(/(?<=[.!?])\s+/).filter(Boolean);
      expect(sentences.length).toBeGreaterThanOrEqual(1);
      expect(sentences.length).toBeLessThanOrEqual(2);
    }
  });

  it("open by themselves only a few times a year", () => {
    const important = WHATS_NEW.filter((item) => item.important).map((item) => Date.parse(`${item.date}T00:00:00Z`));
    for (const day of important) {
      const thatYear = important.filter((other) => other <= day && day - other < 365 * 86_400_000);
      expect(thatYear.length).toBeLessThanOrEqual(4);
    }
  });

  it("show their date as the privacy page does", () => {
    expect(whatsNewDate(items[1])).toBe("7 December 2026");
  });
});
