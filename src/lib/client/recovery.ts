import type { WayBack } from "@/lib/types";

/**
 * Should Home and You ask this person to back up their account?
 *
 * The server decides (server/way-back.ts), from what it has seen: a passkey
 * backed up to Apple or Google, or a recovery key shown to work. This used to
 * be a note kept in the browser, which Safari wiped after a week unused, which
 * other devices never saw, and which only recorded what someone said.
 *
 * An answer missing altogether (a dashboard cached by an older version) says
 * nothing, so nobody is nagged on stale data.
 */
export function backupNeeded(wayBack: WayBack | undefined): boolean {
  return wayBack !== undefined && wayBack !== "safe";
}

// ---------------------------------------------------------------------------

/**
 * The key itself, held only until the user says they have written it down.
 *
 * Not a nicety. The key is generated once, hashed on the server, and shown on
 * exactly one screen — and saving it means leaving the app for a password
 * manager, which is precisely when a phone is most likely to discard the page
 * to reclaim memory. Coming back to a reloaded tab meant the key was gone for
 * good; the only remedy was noticing the warning on the account screen and
 * issuing a new one, which is a poor thing to discover later.
 *
 * `sessionStorage`, deliberately, and worth being straight about the tradeoff:
 * this puts the account's master credential in browser storage for the minute
 * or two between generating it and confirming it is saved. That is a real cost.
 * It buys back the far likelier failure — the key being lost by the very act of
 * going to save it — and the window is small, scoped to one tab, cleared on
 * acknowledgement, and gone when the tab closes. `localStorage` would survive
 * the tab and is not worth it for the same benefit.
 */
const PENDING_KEY = "divvy-recovery-key";

export function stashRecoveryKey(key: string): void {
  try {
    window.sessionStorage.setItem(PENDING_KEY, key);
  } catch {
    // Private mode, or storage disabled. The key is still on screen; this only
    // means a reload cannot bring it back.
  }
}

/** The key from an interrupted setup, if there is one. */
export function stashedRecoveryKey(): string | null {
  try {
    return window.sessionStorage.getItem(PENDING_KEY);
  } catch {
    return null;
  }
}

export function clearStashedRecoveryKey(): void {
  try {
    window.sessionStorage.removeItem(PENDING_KEY);
    window.sessionStorage.removeItem(ASK_FIRST_KEY);
  } catch {
    // Nothing to do; it will go when the tab does.
  }
}

/**
 * Someone who joined from an invite link has just made an account without
 * seeing how to get back into it. The app asks them next, once, starting with
 * the easy way (a passkey) rather than the key itself. Choosing the key clears
 * this, so a reload comes back to the key.
 */
const ASK_FIRST_KEY = "divvy-recovery-ask-first";

export function askHowToProtectFirst(): void {
  try {
    window.sessionStorage.setItem(ASK_FIRST_KEY, "1");
  } catch {
    // Without storage the key can't be stashed either; Home's reminder remains.
  }
}

export function shouldAskHowToProtectFirst(): boolean {
  try {
    return window.sessionStorage.getItem(ASK_FIRST_KEY) === "1";
  } catch {
    return false;
  }
}

export function clearAskHowToProtectFirst(): void {
  try {
    window.sessionStorage.removeItem(ASK_FIRST_KEY);
  } catch {
    // Nothing to do; it will go when the tab does.
  }
}

/**
 * Saves the recovery key as a small text file, for people who'd rather keep a
 * file than paste it into a password manager. Made on the phone; nothing is
 * sent anywhere.
 */
export function saveRecoveryKeyFile(key: string): void {
  const text = [
    "Divvy recovery key",
    "",
    key,
    "",
    "Anyone with this key can open your Divvy account. Keep it private.",
    "To use it: open Divvy, tap \"I already use Divvy\", then \"Sign in with a recovery key\".",
    "",
  ].join("\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "divvy-recovery-key.txt";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
