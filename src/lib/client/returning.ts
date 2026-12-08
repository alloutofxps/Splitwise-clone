import { readStored, removeStored, writeStored } from "./storage";

/**
 * This device has been signed in before.
 *
 * Someone signed out without meaning to be (400 days unused, or a phone that
 * dropped its cookies) sees the welcome screen. Leading with "Get started" there
 * is how a second account gets made, so the screen leads with signing back in.
 *
 * Only a yes or no, nothing about who. Signing out leaves it, since whoever did
 * is likely to be back. Deleting the account clears it.
 */
const KEY = "divvy-signed-in-here";

export function rememberSignedInHere(): void {
  writeStored(KEY, "1");
  // However they got in, a request still waiting here is no longer wanted. Left
  // behind, it would sign whoever opens Divvy next straight back in after
  // signing out.
  forgetHelpSecret();
}

export function wasSignedInHere(): boolean {
  return readStored(KEY) === "1";
}

export function forgetSignedInHere(): void {
  removeStored(KEY);
}

/**
 * Getting back in with friends: the secret that lets this browser, and no
 * other, sign in once the wait is over (server/help.ts). Kept where it outlasts
 * closing Divvy, since the wait is an hour or a day.
 */
const HELP_KEY = "divvy-help-request";

export function keepHelpSecret(secret: string): void {
  writeStored(HELP_KEY, secret);
}

export function helpSecret(): string | null {
  return readStored(HELP_KEY);
}

export function forgetHelpSecret(): void {
  removeStored(HELP_KEY);
}
