"use client";

import * as React from "react";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/client/api";
import type { MeDto } from "@/lib/types";

/** The `autocomplete` a name box needs for its passkey to be offered. */
export const PASSKEY_AUTOFILL = "username webauthn";

/**
 * The passkey offered above the keyboard (RULES G5, sign-in plan phase 3.1).
 *
 * On a new phone, Face ID saved to iCloud or Google is already there, but
 * nothing said so: "Get started" asked for a name and made a second, empty
 * account. Now, while a name box is on screen (setup's "What's your name?",
 * the invite page's "Your name"), the browser is asked to offer this site's
 * passkeys in that box's suggestions: above the keyboard on a phone, in the
 * autofill list on a computer. Picking one signs in instead. Where the phone
 * holds none, nothing at all is shown, so someone new never notices.
 *
 * The box needs `autoComplete={PASSKEY_AUTOFILL}`. The offer stops when the
 * box goes, or when `stop` is called (as the name is sent). Another passkey
 * prompt starting stops it too, which is the browser's rule: one at a time.
 *
 * The passkey code is fetched only once a name box shows, as on the invite
 * page's sign-in (`already-have-divvy.tsx`).
 */
export function usePasskeyAutofill(
  enabled: boolean,
  onSignedIn: (me: MeDto) => void,
): { signingIn: boolean; stop: () => void } {
  const toast = useToast();
  const [signingIn, setSigningIn] = React.useState(false);
  const stopRef = React.useRef<() => void>(() => {});

  const signedIn = React.useEffectEvent((me: MeDto) => onSignedIn(me));
  const failed = React.useEffectEvent((error: unknown) =>
    toast({
      tone: "error",
      title: "Couldn't sign you in",
      description: error instanceof ApiError ? error.message : "Please try again.",
    }),
  );

  React.useEffect(() => {
    if (!enabled) return;
    let live = true;
    // Ours is the request the browser is holding, so stopping it is ours to do.
    let waiting = false;
    let passkey: typeof import("./passkey") | null = null;

    const offer = async () => {
      try {
        passkey ??= await import("./passkey");
      } catch {
        return; // Offline before the code arrived: the name box works as ever.
      }
      if (!live || !(await passkey.passkeyAutofillAvailable()) || !live) return;

      let picked = false;
      waiting = true;
      try {
        const me = await passkey.signInFromAutofill(
          () => {
            picked = true;
            if (live) setSigningIn(true);
          },
          () => live,
        );
        waiting = false;
        if (live) signedIn(me);
      } catch (error) {
        waiting = false;
        if (!live) return;
        setSigningIn(false);
        // Before a pick, a failure is the browser saying no (another prompt
        // took over, or it can't here): the box just stays a name box. After
        // one, the person tried, so they're told, and it's offered again with
        // a fresh challenge (one waiting over 5 minutes has expired).
        if (!picked) return;
        failed(error);
        void offer();
      }
    };

    void offer();
    const stop = () => {
      live = false;
      if (waiting) {
        waiting = false;
        passkey?.stopPasskeyAutofill();
      }
    };
    stopRef.current = stop;
    return stop;
  }, [enabled]);

  return {
    // Still busy after a sign-in, on purpose: setup's name step is on its way
    // out, and shouldn't flash back to "Type your name" first. Where the
    // screen stays, as on the invite page, being signed in turns the offer
    // off (`enabled`), and with it the busy button.
    signingIn: enabled && signingIn,
    stop: React.useCallback(() => stopRef.current(), []),
  };
}
