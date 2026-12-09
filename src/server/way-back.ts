import type { Prisma } from "@/generated/prisma/client";
import type { WayBack } from "@/lib/types";

/**
 * Whether someone could get back into their account after losing this phone
 * (RULES G1), and if not, the quickest thing that would settle it.
 *
 * Decided here, from what the server has seen, rather than from anything a
 * browser remembers. The browser's own note was wiped by Safari after a week
 * unused, lived on one device only, and could only ever record what someone
 * said, not what was true.
 *
 * - **safe:** a passkey the phone said is backed up to the person's Apple or
 *   Google account, or a recovery key that has been shown to work: checked in
 *   You, or used to sign in or to prove who they are.
 * - **check-face-id:** a passkey whose backup Divvy hasn't heard about yet
 *   (made before Divvy asked). One Face ID in Your devices settles it.
 * - **check-key:** anything else. The key may well be saved somewhere, but
 *   nobody has shown it works, and a passkey that is only on this phone goes
 *   with it.
 */
export interface WayBackCredential {
  kind: string;
  backedUp: boolean | null;
  checkedAt: Date | null;
  lastUsedAt: Date | null;
}

export function wayBack(credentials: WayBackCredential[]): WayBack {
  const passkeys = credentials.filter((credential) => credential.kind === "passkey");
  const keys = credentials.filter((credential) => credential.kind === "recovery");
  if (passkeys.some((passkey) => passkey.backedUp === true)) return "safe";
  // A key that signed someone in was in their hands, which is all a check
  // shows. Before checks existed this is the only sign there is.
  if (keys.some((key) => key.checkedAt !== null || key.lastUsedAt !== null)) return "safe";
  if (passkeys.some((passkey) => passkey.backedUp === null)) return "check-face-id";
  return "check-key";
}

/**
 * For someone let back in, by friends (server/help.ts) or with a code made on
 * the server (scripts/let-in.mjs): they had lost their recovery key, or they'd
 * have used it. Whatever a check showed before, Home asks them to back up
 * their account again.
 */
export function forgetKeyChecks(tx: Pick<Prisma.TransactionClient, "credential">, personId: string) {
  return tx.credential.updateMany({ where: { personId, kind: "recovery" }, data: { checkedAt: null, lastUsedAt: null } });
}
