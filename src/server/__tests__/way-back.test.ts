import { describe, expect, it } from "vitest";
import { wayBack, type WayBackCredential } from "../way-back";

const key = (extra: Partial<WayBackCredential> = {}): WayBackCredential => ({
  kind: "recovery",
  backedUp: null,
  checkedAt: null,
  lastUsedAt: null,
  ...extra,
});
const passkey = (backedUp: boolean | null): WayBackCredential => ({
  kind: "passkey",
  backedUp,
  checkedAt: null,
  lastUsedAt: null,
});
const day = new Date("2026-12-01T12:00:00Z");

describe("wayBack (SIGN-IN-PLAN A1)", () => {
  it("asks about a key nobody has shown works", () => {
    expect(wayBack([key()])).toBe("check-key");
  });

  it("is safe with a key that was checked", () => {
    expect(wayBack([key({ checkedAt: day })])).toBe("safe");
  });

  it("is safe with a key that was used to sign in", () => {
    expect(wayBack([key({ lastUsedAt: day })])).toBe("safe");
  });

  it("is safe with a passkey backed up to Apple or Google", () => {
    expect(wayBack([key(), passkey(true)])).toBe("safe");
  });

  it("asks for one Face ID when a passkey's backup isn't known yet", () => {
    expect(wayBack([key(), passkey(null)])).toBe("check-face-id");
  });

  it("asks about the key when the only passkey is on this phone alone", () => {
    expect(wayBack([key(), passkey(false)])).toBe("check-key");
  });

  it("prefers settling it with Face ID when one passkey is unknown and another is on this phone alone", () => {
    expect(wayBack([key(), passkey(false), passkey(null)])).toBe("check-face-id");
  });

  it("asks about the key with no way back at all", () => {
    expect(wayBack([])).toBe("check-key");
  });
});
