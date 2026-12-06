import { afterEach, describe, expect, it, vi } from "vitest";
import { canShareRecoveryKey, shareRecoveryKey } from "../recovery";
import { findRecoveryKey } from "@/lib/recovery-key";

/**
 * "Save to Notes or Files" (RULES G3): the key goes into the phone's share
 * menu as the same file "Save as file" makes, and every browser that can't do
 * that still ends up with the key saved somewhere.
 */

const KEY = `dvy_${"Ab3_".repeat(10)}xyz`;

/** A pretend page for the download fallback: records the link it clicks. */
function stubPage() {
  const clicked: { download: string }[] = [];
  vi.stubGlobal("document", {
    createElement: () => {
      const link = { href: "", download: "", click: () => clicked.push(link), remove: () => {} };
      return link;
    },
    body: { appendChild: () => {} },
  });
  vi.stubGlobal("window", { setTimeout: () => 0 });
  return clicked;
}

afterEach(() => vi.unstubAllGlobals());

describe("shareRecoveryKey", () => {
  it("shares the key file where files can be shared", async () => {
    const clicked = stubPage();
    const share = vi.fn((_: ShareData) => Promise.resolve());
    vi.stubGlobal("navigator", { share, canShare: () => true });

    expect(await shareRecoveryKey(KEY)).toBe("shared");
    const file = share.mock.calls[0][0].files![0];
    expect(file.name).toBe("divvy-recovery-key.txt");
    expect(file.type).toBe("text/plain");
    // It can be picked back in to check the key or sign in (G4).
    expect(findRecoveryKey(await file.text())).toBe(KEY);
    expect(clicked).toEqual([]);
  });

  it("shares the words where only words can be shared", async () => {
    stubPage();
    const share = vi.fn((_: ShareData) => Promise.resolve());
    vi.stubGlobal("navigator", { share, canShare: () => false });

    expect(await shareRecoveryKey(KEY)).toBe("shared");
    const data = share.mock.calls[0][0];
    expect(data.files).toBeUndefined();
    expect(findRecoveryKey(data.text!)).toBe(KEY);
  });

  it("does nothing more when the menu is closed", async () => {
    const clicked = stubPage();
    vi.stubGlobal("navigator", {
      canShare: () => true,
      share: () => Promise.reject(new DOMException("closed", "AbortError")),
    });

    expect(await shareRecoveryKey(KEY)).toBe("cancelled");
    expect(clicked).toEqual([]);
  });

  it("saves the file when the menu fails", async () => {
    const clicked = stubPage();
    vi.stubGlobal("navigator", {
      canShare: () => true,
      share: () => Promise.reject(new DOMException("no targets", "NotAllowedError")),
    });

    expect(await shareRecoveryKey(KEY)).toBe("downloaded");
    expect(clicked.map((link) => link.download)).toEqual(["divvy-recovery-key.txt"]);
  });

  it("saves the file where there's no share menu at all", async () => {
    const clicked = stubPage();
    vi.stubGlobal("navigator", {});

    expect(await shareRecoveryKey(KEY)).toBe("downloaded");
    expect(clicked).toHaveLength(1);
  });
});

describe("canShareRecoveryKey", () => {
  it("is only true where there is a share menu", () => {
    vi.stubGlobal("navigator", {});
    expect(canShareRecoveryKey()).toBe(false);
    vi.stubGlobal("navigator", { share: () => Promise.resolve() });
    expect(canShareRecoveryKey()).toBe(true);
  });
});
