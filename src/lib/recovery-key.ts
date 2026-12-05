/**
 * Finding a recovery key in whatever someone gives back to Divvy: the file it
 * saved, a note they pasted it into, or the key spaced out or wrapped.
 *
 * A key is `dvy_` and 43 characters (32 random bytes, base64url; `codes.ts`).
 * Pure, so the browser can pull it out of a picked file before anything is
 * sent, and so it's tested on its own.
 */

const EXACT = /dvy_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/;
const ANYWHERE = /dvy_[A-Za-z0-9_-]{43}/;

export function findRecoveryKey(text: string): string | null {
  const direct = EXACT.exec(text);
  if (direct) return direct[0];
  // Spaced out ("dvy_k7fqm2xp abcd..."), or broken across lines by a
  // notes app. Squeezing the spaces out joins it back up; the words around it
  // join on too, so this takes exactly a key's length.
  const joined = ANYWHERE.exec(text.replace(/\s+/g, ""));
  return joined ? joined[0] : null;
}
