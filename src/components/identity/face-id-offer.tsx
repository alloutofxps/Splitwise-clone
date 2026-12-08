"use client";

import * as React from "react";
import { ScanFace } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button, cn, haptic } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/client/api";
import { keys } from "@/lib/client/cache-contract";

/** How they've just signed in on this phone. */
export type SignedInWith = "key" | "code" | "friends";

const WORDS: Record<SignedInWith, { title: string; without: string }> = {
  key: { title: "Skip the key next time", without: "your recovery key" },
  code: { title: "Skip the code next time", without: "a sign-in code" },
  friends: { title: "Skip the calls next time", without: "your friends’ help" },
};

/**
 * Right after signing in on a new phone with the recovery key, a sign-in code
 * or friends' help, Divvy offers Face ID or a fingerprint there, once (RULES G6), so next
 * time is one look instead of finding the key again.
 *
 * Only where the phone can do it (`hasPlatformAuthenticator`), which whoever
 * shows this checks first, and only as the screen straight after that
 * sign-in: "Not now" moves on, and nothing asks again until they next sign
 * in with a key or code. Signing in with a passkey never leads here.
 *
 * The passkey code is fetched on the tap: on the invite page most people
 * never come this way.
 *
 * `children` is what stays above it (the group, on the invite page), which
 * also has no frame below it to keep the buttons off the phone's edge.
 */
export function FaceIdOffer({
  via,
  onDone,
  children,
}: {
  via: SignedInWith;
  onDone: () => void;
  children?: React.ReactNode;
}) {
  const toast = useToast();
  const client = useQueryClient();
  const [busy, setBusy] = React.useState(false);
  const title = React.useRef<HTMLHeadingElement>(null);
  // Under the invite's group name, which is the page's main heading.
  const Heading = children ? "h2" : "h1";

  // The button that was tapped has gone, so keyboard and screen reader users
  // carry on from here.
  React.useEffect(() => {
    title.current?.focus({ preventScroll: true });
  }, []);

  const setUp = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const passkey = await import("./passkey");
      try {
        await passkey.registerPasskey();
      } catch (error) {
        if (error instanceof passkey.PasskeyCancelled) {
          setBusy(false);
          return;
        }
        throw error;
      }
      haptic([10, 40, 10]);
      toast({ tone: "success", title: "You can get back in with your face or fingerprint" });
      // A passkey backed up to Apple or Google settles "Back up your account".
      void client.invalidateQueries({ queryKey: keys.dashboard });
      onDone();
    } catch (error) {
      setBusy(false);
      // The phone already holds one of this account's passkeys (iCloud or
      // Google brought it across), so there's nothing to set up.
      if ((error as { name?: string })?.name === "InvalidStateError") {
        toast({ tone: "success", title: "Face ID or fingerprint is already set up here" });
        onDone();
        return;
      }
      toast({
        tone: "error",
        title: "That didn’t work",
        description:
          error instanceof ApiError ? error.message : "Try again. You can also add a passkey later in You, Your devices.",
      });
    }
  };

  return (
    <div className="flex flex-1 flex-col">
      {children}
      <div className={cn("flex flex-1 flex-col justify-center", children ? "pt-7" : null)}>
        <span className="flex size-12 items-center justify-center rounded-full bg-surface-2 text-text">
          <ScanFace className="size-6" strokeWidth={1.75} />
        </span>
        <Heading
          ref={title}
          tabIndex={-1}
          className="mt-5 text-heading font-semibold tracking-[-0.02em] text-text outline-none"
        >
          {WORDS[via].title}
        </Heading>
        <p className="mt-2 text-body-lg leading-relaxed text-muted">
          Set up Face ID or fingerprint, and you won&rsquo;t need {WORDS[via].without} to get back in.
        </p>
      </div>

      <div className={cn("space-y-2 pt-8", children ? "pb-[max(1.5rem,env(safe-area-inset-bottom))]" : null)}>
        <Button variant="primary" size="lg" fullWidth loading={busy} onClick={() => void setUp()}>
          Use Face ID or fingerprint
        </Button>
        <Button variant="ghost" size="md" fullWidth disabled={busy} onClick={onDone}>
          Not now
        </Button>
      </div>
    </div>
  );
}
