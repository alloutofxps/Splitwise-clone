/**
 * The browser half of the passkey ceremonies.
 *
 * Thin on purpose. Everything that decides anything — which credentials are
 * allowed, whether a signature is genuine, what a session is — happens on the
 * server; this file exists to carry JSON to the platform authenticator and
 * back, and to turn the two failures that are not really failures into
 * silence.
 */

import {
  startAuthentication,
  startRegistration,
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  WebAuthnAbortService,
} from "@simplewebauthn/browser";
import { api } from "@/lib/client/api";
import type { MeDto } from "@/lib/types";

export function passkeysSupported(): boolean {
  try {
    return browserSupportsWebAuthn();
  } catch {
    return false;
  }
}

/**
 * True when the device can offer a passkey it already holds.
 *
 * Used to decide whether the sign-in screen shows the button at all. A button
 * that opens a system sheet saying "no passkeys found" teaches people the
 * feature is broken.
 */
export async function hasPlatformAuthenticator(): Promise<boolean> {
  try {
    if (!passkeysSupported()) return false;
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

/**
 * A cancelled prompt is not an error.
 *
 * Dismissing the Face ID sheet throws `NotAllowedError`, and so does letting it
 * time out. Both mean "not now", and surfacing a red toast for either would
 * punish somebody for changing their mind.
 */
export class PasskeyCancelled extends Error {
  constructor() {
    super("Passkey prompt dismissed.");
    this.name = "PasskeyCancelled";
  }
}

function rethrow(error: unknown): never {
  const name = (error as { name?: string })?.name;
  if (name === "NotAllowedError" || name === "AbortError") throw new PasskeyCancelled();
  throw error;
}

/**
 * Registers a passkey for the signed-in person, and says whether the phone
 * saved it to an Apple, Google or password-manager account (`null` when it
 * didn't say). One that isn't saved there is lost with the phone.
 */
export async function registerPasskey(label?: string): Promise<{ backedUp: boolean | null }> {
  const { options } = await api.get<{ options: Parameters<typeof startRegistration>[0]["optionsJSON"] }>(
    "/api/identity/passkeys/register",
  );

  let response;
  try {
    response = await startRegistration({ optionsJSON: options });
  } catch (error) {
    rethrow(error);
  }

  const { credential } = await api.post<{ credential: { backedUp: boolean | null } }>(
    "/api/identity/passkeys/register",
    { response, label },
  );
  return { backedUp: credential.backedUp };
}

/**
 * A passkey's signature for the server to check, without signing in: for
 * confirming it's you before deleting your account. The challenge comes from
 * the same place as signing in's, so the server checks it the same way.
 */
export async function provePasskey(): Promise<Parameters<typeof api.post>[1]> {
  const { options } = await api.get<{ options: Parameters<typeof startAuthentication>[0]["optionsJSON"] }>(
    "/api/identity/passkeys/auth",
  );
  try {
    return await startAuthentication({ optionsJSON: options });
  } catch (error) {
    rethrow(error);
  }
}

/**
 * Whether the passkey on this device is backed up to an Apple, Google or
 * password-manager account, which is what carries it to a new phone. Asks for
 * Face ID or a fingerprint once; signs nothing in.
 */
export async function checkPasskeyBackup(): Promise<boolean | null> {
  const response = await provePasskey();
  const { backedUp } = await api.post<{ backedUp: boolean | null }>("/api/identity/passkeys/check", {
    response,
  });
  return backedUp;
}

/**
 * Whether this browser can offer passkeys in a typing box's suggestions:
 * above the keyboard on a phone, in the autofill list on a computer.
 */
export async function passkeyAutofillAvailable(): Promise<boolean> {
  try {
    return await browserSupportsWebAuthnAutofill();
  } catch {
    return false;
  }
}

/**
 * Offers this site's passkeys in the suggestions of the box whose
 * `autocomplete` ends in "webauthn", and waits, for as long as it takes, for
 * the person to pick one. Nothing is shown when the phone holds none.
 *
 * `onPicked` is called once they have, while the server checks it. Stopped
 * (`stopPasskeyAutofill`, or any other passkey prompt starting), it rejects
 * with `PasskeyCancelled`. So it does when `wanted` says no once the
 * challenge arrives: stopped while it was on its way, there was nothing yet
 * for the browser to take back.
 */
export async function signInFromAutofill(onPicked: () => void, wanted: () => boolean): Promise<MeDto> {
  const { options } = await api.get<{ options: Parameters<typeof startAuthentication>[0]["optionsJSON"] }>(
    "/api/identity/passkeys/auth",
  );
  if (!wanted()) throw new PasskeyCancelled();

  let response;
  try {
    response = await startAuthentication({ optionsJSON: options, useBrowserAutofill: true });
  } catch (error) {
    rethrow(error);
  }

  onPicked();
  const { me } = await api.post<{ me: MeDto }>("/api/identity/passkeys/auth", { response });
  return me;
}

/** Takes the passkey back out of the suggestions. */
export function stopPasskeyAutofill(): void {
  WebAuthnAbortService.cancelCeremony();
}

/** Signs in with whatever passkey the device offers for this site. */
export async function signInWithPasskey(): Promise<MeDto> {
  const { options } = await api.get<{ options: Parameters<typeof startAuthentication>[0]["optionsJSON"] }>(
    "/api/identity/passkeys/auth",
  );

  let response;
  try {
    response = await startAuthentication({ optionsJSON: options });
  } catch (error) {
    rethrow(error);
  }

  const { me } = await api.post<{ me: MeDto }>("/api/identity/passkeys/auth", { response });
  return me;
}
