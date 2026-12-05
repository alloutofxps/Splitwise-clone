import { describe, expect, it } from "vitest";
import { generateSecret } from "../codes";
import { findRecoveryKey } from "../recovery-key";

describe("findRecoveryKey", () => {
  const key = generateSecret();

  it("finds the key in the file Divvy saves", () => {
    const file = [
      "Divvy recovery key",
      "",
      key,
      "",
      "Anyone with this key can open your Divvy account. Keep it private.",
    ].join("\n");
    expect(findRecoveryKey(file)).toBe(key);
  });

  it("finds it pasted on its own, or in a sentence", () => {
    expect(findRecoveryKey(key)).toBe(key);
    expect(findRecoveryKey(`My Divvy key is ${key}. Don't share it.`)).toBe(key);
  });

  it("joins a key that was spaced out or wrapped by a notes app", () => {
    const spaced = `${key.slice(0, 12)} ${key.slice(12, 30)}\n${key.slice(30)}`;
    expect(findRecoveryKey(`Divvy\n${spaced}\nkeep safe`)).toBe(key);
  });

  it("finds nothing in a file without a key", () => {
    expect(findRecoveryKey("shopping list: milk, eggs")).toBeNull();
    expect(findRecoveryKey("dvy_tooShort")).toBeNull();
    expect(findRecoveryKey("")).toBeNull();
  });
});
