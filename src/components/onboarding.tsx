"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { DURATION, EASE_ENTER, EASE_EXIT } from "./ui/motion";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Check,
  ChevronLeft,
  Download,
  Copy,
  KeyRound,
  ShieldCheck,
  TriangleAlert,
  WifiOff,
} from "lucide-react";
import { Button, haptic } from "./ui/primitives";
import { useToast } from "./ui/toast";
import { Wordmark } from "./app-shell";
import { api, ApiError } from "@/lib/client/api";
import { keys } from "@/lib/client/queries";
import { openedFromHomeScreen } from "@/lib/client/home-screen";
import { LOST_KEY_HELP, SIGN_IN_CODE_HELP, claimSignInCode } from "@/lib/client/sign-in-code";
import { helpSecret, wasSignedInHere } from "@/lib/client/returning";
import { InAppBrowserNotice } from "./in-app-browser-notice";
import { ReportSheet } from "./report-sheet";
import { CantGetIn } from "./identity/cant-get-in";
import {
  clearAskHowToProtectFirst,
  clearStashedRecoveryKey,
  saveRecoveryKeyFile,
  stashRecoveryKey,
  shouldAskHowToProtectFirst,
  stashedRecoveryKey,
} from "@/lib/client/recovery";
import { EmojiPicker } from "./ui/emoji-picker";
import { colorForName, hueVar, initials } from "@/lib/avatar";
import {
  PasskeyCancelled,
  hasPlatformAuthenticator,
  registerPasskey,
  signInWithPasskey,
} from "./identity/passkey";
import { CurrencyPicker } from "./expense/currency-picker";
import { guessCurrency } from "@/lib/guess-currency";
import type { MeDto } from "@/lib/types";
import { FlowMap } from "./flow/flow-map";
import { ShareKeyButton } from "./identity/share-key-button";
import { KeyInput } from "./identity/key-input";
import { FaceIdOffer, type SignedInWith } from "./identity/face-id-offer";
import { FriendsStep } from "./identity/friends-step";
import { PASSKEY_AUTOFILL, usePasskeyAutofill } from "./identity/passkey-autofill";
import { findRecoveryKey } from "@/lib/recovery-key";
import { KeyboardPage, KeyboardPageFooter } from "@/components/ui/keyboard-page";

/**
 * Setup.
 *
 * There is no sign-up here because there are no accounts. What replaces it is
 * one question - what should we call you - and one thing to keep safe. That is
 * the whole trade this app makes: no email, no password, no verification link,
 * in exchange for the user being responsible for a recovery key.
 *
 * Which means the recovery step cannot be skipped past casually. It is the one
 * screen in the app that deliberately slows the user down, because a person who
 * loses this key loses their history, and telling them that afterwards is far
 * too late.
 */

type Step = "welcome" | "profile" | "protect" | "key-too" | "recovery" | "restore" | "code" | "friends" | "face-id";


const BACK_IN = /^[?]back-in\b/;

export function Onboarding({ onFinished }: { onFinished: () => void }) {
  /*
   * Setup resumes where it was interrupted.
   *
   * Saving the key means leaving for a password manager, and a phone will
   * happily discard a backgrounded tab while that happens. Reading the stash
   * during the initial state means the reloaded page comes back to the
   * recovery screen rather than to the welcome screen — which was the worse
   * outcome twice over: the key was unrecoverable, and the obvious next move
   * was to sign up again and end up with a second, empty account.
   *
   * Someone who has just joined from an invite link hasn't been asked yet, so
   * they start one step earlier, on the choice.
   *
   * Someone waiting to get back in with friends' help comes back to that, and
   * the invite page sends them to it as /?back-in.
   */
  const resumed = typeof window === "undefined" ? null : stashedRecoveryKey();
  const [step, setStep] = React.useState<Step>(() =>
    resumed
      ? shouldAskHowToProtectFirst()
        ? "protect"
        : "recovery"
      : typeof window !== "undefined" && (helpSecret() || BACK_IN.test(window.location.search))
        ? "friends"
        : "welcome",
  );
  React.useEffect(() => {
    if (BACK_IN.test(window.location.search)) window.history.replaceState(null, "", window.location.pathname);
  }, []);
  const [recoveryKey, setRecoveryKey] = React.useState<string | null>(resumed);
  // Just joined from an invite, rather than signing up here: they may say
  // "Not now" (SIGN-IN-PLAN decision 1).
  const [invited] = React.useState(() => Boolean(resumed) && shouldAskHowToProtectFirst());
  const [signedInWith, setSignedInWith] = React.useState<SignedInWith>("key");
  // "I already use Divvy" was tapped. Kept here rather than in the welcome
  // screen, so Back from the key or code screen returns to the ways to sign
  // in, not to "Get started" with them folded away.
  const [returning, setReturning] = React.useState(false);

  // From "I can't get in", on any of the screens below.
  const withFriends = () => {
    setReturning(true);
    setStep("friends");
  };

  const router = useRouter();

  /*
   * Signed in on this phone with the key, a code or friends' help: Face ID is offered here
   * once, where the phone has it (RULES G6). Setup stays on screen until
   * `onFinished` (app-gate.tsx), so the offer can come after signing in.
   *
   * The page is refreshed for the new sign-in once, on the way out, as the
   * app takes over from setup.
   */
  const backIn = () => {
    router.refresh();
    onFinished();
  };
  const signedIn = async (via: SignedInWith) => {
    if (await hasPlatformAuthenticator()) {
      setSignedInWith(via);
      setStep("face-id");
    } else {
      backIn();
    }
  };

  return (
    <KeyboardPage className="relative mx-auto flex min-h-[100dvh] w-full max-w-[440px] flex-col px-6 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(2rem,var(--top-safe))]">
      <AnimatePresence mode="wait">
        {step === "welcome" ? (
          <StepShell key="welcome">
            <Welcome
              returning={returning}
              onReturning={() => setReturning(true)}
              onStart={() => setStep("profile")}
              onRestore={() => setStep("restore")}
              onCode={() => setStep("code")}
              onFriends={withFriends}
            />
          </StepShell>
        ) : null}

        {step === "profile" ? (
          <StepShell key="profile">
            <ProfileStep
              onDone={(key) => {
                stashRecoveryKey(key);
                setRecoveryKey(key);
                setStep("protect");
              }}
              onBack={() => setStep("welcome")}
              onFinished={onFinished}
            />
          </StepShell>
        ) : null}

        {step === "protect" ? (
          <StepShell key="protect">
            <ProtectStep
              canSkip={invited}
              onRecoveryKey={() => {
                clearAskHowToProtectFirst();
                setStep("recovery");
              }}
              onOnlyHere={() => setStep("key-too")}
              onFinished={onFinished}
            />
          </StepShell>
        ) : null}

        {step === "key-too" ? (
          <StepShell key="key-too">
            <KeyTooStep
              canSkip={invited}
              onRecoveryKey={() => {
                clearAskHowToProtectFirst();
                setStep("recovery");
              }}
              onFinished={onFinished}
            />
          </StepShell>
        ) : null}

        {step === "recovery" && recoveryKey ? (
          <StepShell key="recovery">
            <RecoveryStep recoveryKey={recoveryKey} onFinished={onFinished} />
          </StepShell>
        ) : null}

        {step === "restore" ? (
          <StepShell key="restore">
            <RestoreStep onBack={() => setStep("welcome")} onSignedIn={() => signedIn("key")} onFriends={withFriends} />
          </StepShell>
        ) : null}

        {step === "code" ? (
          <StepShell key="code">
            <CodeStep onBack={() => setStep("welcome")} onSignedIn={() => signedIn("code")} onFriends={withFriends} />
          </StepShell>
        ) : null}

        {step === "friends" ? (
          <StepShell key="friends">
            <FriendsStep
              onBack={() => {
                setReturning(true);
                setStep("welcome");
              }}
              onSignedIn={() => signedIn("friends")}
            />
          </StepShell>
        ) : null}

        {step === "face-id" ? (
          <StepShell key="face-id">
            <FaceIdOffer via={signedInWith} onDone={backIn} />
          </StepShell>
        ) : null}
      </AnimatePresence>
    </KeyboardPage>
  );
}

function StepShell({ children }: { children: React.ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, x: 24 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -24, pointerEvents: "none", transition: { duration: DURATION.quick, ease: EASE_EXIT } }}
      transition={{ duration: DURATION.arrive, ease: EASE_ENTER }}
      className="flex flex-1 flex-col"
    >
      {children}
    </motion.div>
  );
}

// ---------------------------------------------------------------------------

/** How a page is opened doesn't change while it's open. */
const noChanges = () => () => {};

function Welcome({
  returning,
  onReturning,
  onStart,
  onRestore,
  onCode,
  onFriends,
}: {
  returning: boolean;
  onReturning: () => void;
  onStart: () => void;
  onRestore: () => void;
  onCode: () => void;
  onFriends: () => void;
}) {
  const toast = useToast();
  const client = useQueryClient();
  const [passkeyReady, setPasskeyReady] = React.useState(false);
  const [signingIn, setSigningIn] = React.useState(false);
  const [reporting, setReporting] = React.useState(false);
  // Opened from the home screen with nobody signed in: almost always someone
  // who already uses Divvy. iPhone copies Safari's sign-in to a home-screen
  // app once, when it's added, and a known iOS 17 fault can drop it later;
  // "Get started" then made them a second, empty account. So signing back in
  // comes first there (findings item 34).
  // The same goes for a device that has been signed in before, wherever it's
  // opened: 400 days unused signs a phone out.
  const fromHomeScreen = React.useSyncExternalStore(noChanges, openedFromHomeScreen, () => false);
  const signedInBefore = React.useSyncExternalStore(noChanges, wasSignedInHere, () => false);
  const signInFirst = fromHomeScreen || signedInBefore;

  /*
   * The passkey button appears only once the device says it actually holds
   * one. Offering it unconditionally means most first-time visitors tap it and
   * get a system sheet saying "no passkeys found", which teaches them the
   * feature is broken before they have an account to use it with.
   */
  React.useEffect(() => {
    let live = true;
    void hasPlatformAuthenticator().then((ready) => {
      if (live) setPasskeyReady(ready);
    });
    return () => {
      live = false;
    };
  }, []);

  async function withPasskey() {
    setSigningIn(true);
    try {
      await signInWithPasskey();
      await client.invalidateQueries();
    } catch (error) {
      if (!(error instanceof PasskeyCancelled)) {
        toast({
          tone: "error",
          title: "Couldn't sign you in",
          description:
            error instanceof ApiError
              ? error.message
              : "Try your recovery key instead.",
        });
      }
    } finally {
      setSigningIn(false);
    }
  }

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex flex-1 flex-col justify-center py-4">
        <Wordmark className="mb-2" />
        <InAppBrowserNotice className="my-3" />

        {/* The product in three seconds: who owes whom, untangled. Someone
            signing back in knows, and it pushed their buttons off a small phone. */}
        {signInFirst ? null : <WelcomeFlow />}

        <h1 className="mt-2 text-display font-semibold leading-[1.1] tracking-[-0.03em] text-text">
          Split costs with friends.
        </h1>
        <p className="mt-3 text-body-lg leading-relaxed text-muted">
          Divvy keeps track of who owes who, and the easiest way to pay back.
        </p>

        <ul className="mt-5 flex flex-wrap gap-2">
          <Feature icon={<KeyRound className="size-3.5" />}>No email or password</Feature>
          <Feature icon={<ShieldCheck className="size-3.5" />}>Free, no ads</Feature>
          <Feature icon={<WifiOff className="size-3.5" />}>Works offline</Feature>
        </ul>
      </div>

      {signInFirst ? (
        <div className="space-y-2">
          <p className="pb-1 text-center text-body text-muted">Already use Divvy? Sign back in.</p>
          {passkeyReady ? (
            <Button variant="primary" size="lg" fullWidth loading={signingIn} onClick={() => void withPasskey()}>
              Sign in with fingerprint or face
            </Button>
          ) : null}
          <Button variant={passkeyReady ? "secondary" : "primary"} size="lg" fullWidth onClick={onRestore}>
            Sign in with a recovery key
          </Button>
          <Button variant="secondary" size="lg" fullWidth onClick={onCode}>
            Sign in with a code
          </Button>
          <Button variant="ghost" size="md" fullWidth onClick={onStart}>
            I&rsquo;m new to Divvy
          </Button>
        </div>
      ) : (
      <div className="space-y-2">
        <Button variant="primary" size="lg" fullWidth onClick={onStart}>
          Get started
          <ArrowRight className="size-[18px]" />
        </Button>
        {returning ? (
          <>
            {passkeyReady ? (
              <Button
                variant="secondary"
                size="lg"
                fullWidth
                loading={signingIn}
                onClick={() => void withPasskey()}
              >
                Sign in with fingerprint or face
              </Button>
            ) : null}
            <Button variant="secondary" size="lg" fullWidth onClick={onRestore}>
              Sign in with a recovery key
            </Button>
            <Button variant="secondary" size="lg" fullWidth onClick={onCode}>
              Sign in with a code
            </Button>
          </>
        ) : (
          <Button variant="ghost" size="md" fullWidth onClick={onReturning}>
            I already use Divvy
          </Button>
        )}
      </div>
      )}
      {/* Not being able to get in is often what's wrong, so it's here too.
          With the ways to sign in showing, it says so (SIGN-IN-PLAN 6.1). */}
      {signInFirst || returning ? (
        <CantGetIn friends={onFriends} className="mx-auto mt-3" />
      ) : (
        <>
          <button
            type="button"
            onClick={() => setReporting(true)}
            className="tap-44 relative mx-auto mt-3 py-1 text-body font-medium text-muted underline-offset-2 hover:underline"
          >
            Something wrong? Tell us
          </button>
          <ReportSheet open={reporting} onClose={() => setReporting(false)} />
        </>
      )}
    </div>
  );
}

/**
 * Four people and six tangled lines, which untangle into two: what Divvy
 * does, shown rather than described. Plays once. With Reduce Motion it simply
 * shows the two lines.
 */
const DEMO_PEOPLE = [
  { id: "demo-you", displayName: "You", avatarColor: "cobalt", avatarEmoji: null, isGhost: false },
  { id: "demo-ana", displayName: "Ana", avatarColor: "coral", avatarEmoji: null, isGhost: false },
  { id: "demo-sam", displayName: "Sam", avatarColor: "teal", avatarEmoji: null, isGhost: false },
  { id: "demo-leo", displayName: "Leo", avatarColor: "amber", avatarEmoji: null, isGhost: false },
] as const;
const TANGLE = [
  ["demo-ana", "demo-you", 30n],
  ["demo-sam", "demo-you", 20n],
  ["demo-leo", "demo-ana", 15n],
  ["demo-sam", "demo-leo", 10n],
  ["demo-you", "demo-leo", 5n],
  ["demo-ana", "demo-sam", 8n],
] as const;
const UNTANGLED = [
  ["demo-sam", "demo-you", 22n],
  ["demo-ana", "demo-you", 23n],
] as const;

function WelcomeFlow() {
  const reduce = useReducedMotion();
  const [stage, setStage] = React.useState<0 | 1 | 2>(reduce ? 2 : 0);

  React.useEffect(() => {
    if (reduce) return;
    const draw = window.setTimeout(() => setStage(1), 250);
    const untangle = window.setTimeout(() => setStage(2), 2100);
    return () => {
      window.clearTimeout(draw);
      window.clearTimeout(untangle);
    };
  }, [reduce]);

  const edges = (stage === 0 ? [] : stage === 1 ? TANGLE : UNTANGLED).map(([fromPersonId, toPersonId, amount]) => ({
    fromPersonId,
    toPersonId,
    amount,
  }));

  return (
    <FlowMap
      people={DEMO_PEOPLE.map((person) => ({ ...person }))}
      edges={edges}
      currency="EUR"
      meId="demo-you"
      labels={false}
      size={260}
      className="pointer-events-none -my-2"
    />
  );
}

function Feature({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-caption font-medium text-text">
      <span className="text-muted">{icon}</span>
      {children}
    </li>
  );
}

// ---------------------------------------------------------------------------

function ProfileStep({
  onDone,
  onBack,
  onFinished,
}: {
  onDone: (recoveryKey: string) => void;
  onBack: () => void;
  onFinished: () => void;
}) {
  const toast = useToast();
  const router = useRouter();
  const client = useQueryClient();

  /*
   * Someone with Divvy on another phone, whose Face ID came across with
   * iCloud or Google, is offered it above the keyboard as they start typing
   * a name (RULES G5). Picking it signs them in, as "I already use Divvy"
   * would have, instead of making a second account.
   */
  const autofill = usePasskeyAutofill(true, () => {
    void (async () => {
      await client.invalidateQueries();
      haptic([10, 40, 10]);
      toast({ tone: "success", title: "Welcome back" });
      router.refresh();
      onFinished();
    })();
  });

  const [name, setName] = React.useState("");
  const [emoji, setEmoji] = React.useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [currency, setCurrency] = React.useState(() => guessCurrency());
  const [currencyOpen, setCurrencyOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  // A colour is picked for you from your name until you choose one yourself.
  const [chosenColor, setChosenColor] = React.useState<string | null>(null);

  const color = chosenColor ?? colorForName(name || "divvy");
  const canSubmit = name.trim().length > 0 && !saving && !autofill.signingIn;

  const submit = async () => {
    if (!canSubmit) return;
    // A new account from here on, so a passkey picked now would sign in to
    // a different one.
    autofill.stop();
    setSaving(true);
    try {
      const result = await api.post<{ me: MeDto; recoveryKey: string }>("/api/identity", {
        displayName: name.trim(),
        avatarColor: color,
        avatarEmoji: emoji,
        defaultCurrency: currency,
      });
      // The account exists from here on, and its key has been shown to nobody.
      // Nothing needs recording for that: until a backed-up passkey or a checked
      // key says otherwise, the server has Home and You ask them to back up.
      haptic([10, 40, 10]);
      onDone(result.recoveryKey);
    } catch (error) {
      toast({
        tone: "error",
        title: "Something went wrong",
        description: error instanceof ApiError ? error.message : "Please try again.",
      });
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-1 flex-col">
      <button
        onClick={onBack}
        className="tap-44 relative -ml-1 mb-8 flex items-center gap-1 self-start py-2 text-body-lg font-medium text-text"
      >
        <ChevronLeft className="size-5" strokeWidth={1.75} />
        Back
      </button>

      <h1 className="text-heading font-semibold tracking-[-0.02em] text-text">
        What&rsquo;s your name?
      </h1>
      <p className="mt-2 text-subhead leading-relaxed text-muted">
        Your friends will see this next to your expenses.
      </p>

      {/* One field, with you beside it in your colour, updating as you type. */}
      <div className="mt-8 flex items-center gap-3">
        <span
          className="flex size-14 shrink-0 items-center justify-center rounded-full text-title-lg font-semibold text-[var(--on-person)] transition-colors duration-300"
          style={{ background: hueVar(color) }}
          aria-hidden
        >
          {emoji ?? (name.trim() ? initials(name) : "?")}
        </span>
        <input
          dir="auto"
          value={name}
          onChange={(event) => setName(event.target.value.slice(0, 60))}
          onKeyDown={(event) => void (event.key === "Enter" && submit())}
          // A hint, not a name: an example name in the box read as already
          // filled in, beside a Continue that wouldn't press.
          placeholder="Your first name"
          aria-label="Your name"
          aria-describedby={name.trim() ? undefined : "name-needed"}
          autoFocus
          // Not "given-name": this is what has the phone offer a Divvy passkey
          // above the keyboard (usePasskeyAutofill).
          autoComplete={PASSKEY_AUTOFILL}
          enterKeyHint="done"
          className="h-12 min-w-0 flex-1 rounded-[var(--radius-md)] border border-field-edge bg-surface-2 px-4 text-input font-medium text-text outline-none transition placeholder:text-subtle focus:ring-[1.5px] focus:ring-text"
        />
      </div>
      <button
        type="button"
        onClick={() => {
          haptic();
          setPickerOpen(true);
        }}
        className="tap-44 relative mt-2 self-start rounded-[var(--radius-sm)] px-1 py-1 text-body text-muted underline-offset-2 hover:text-text hover:underline"
      >
        Change colour or emoji
      </button>

      <EmojiPicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        value={emoji}
        onSelect={setEmoji}
        initials={name.trim() ? initials(name) : "Aa"}
        color={color}
        onColor={setChosenColor}
      />

      {/* Worked out from where the phone is; one tap to change. */}
      <p className="mt-6 text-body text-muted">
        Your currency: <span className="font-medium text-text">{currency}</span>
        {" · "}
        <button
          type="button"
          onClick={() => {
            haptic();
            setCurrencyOpen(true);
          }}
          className="tap-44 relative text-text underline underline-offset-2"
        >
          Change
        </button>
      </p>
      <CurrencyPicker
        open={currencyOpen}
        onClose={() => setCurrencyOpen(false)}
        value={currency}
        onChange={(code) => {
          setCurrency(code);
          setCurrencyOpen(false);
        }}
      />

      <KeyboardPageFooter className="mt-auto pt-8">
        {name.trim() || autofill.signingIn ? null : (
          <p id="name-needed" className="mb-2 text-center text-caption font-semibold text-muted">
            Type your name to continue
          </p>
        )}
        {/* Busy, too, while a passkey picked above the keyboard is checked. */}
        <Button
          variant="primary"
          size="lg"
          fullWidth
          loading={saving || autofill.signingIn}
          disabled={!canSubmit}
          onClick={() => void submit()}
        >
          Continue
        </Button>
      </KeyboardPageFooter>
    </div>
  );
}


// ---------------------------------------------------------------------------

/**
 * Leaves setup for the app, without the key screen. The key made at sign-up
 * is not kept: it was never shown, and storing a live credential for no
 * reason is how it leaks. A new one can be made from You whenever it's
 * wanted.
 */
function useLeaveSetup(onFinished: () => void) {
  const client = useQueryClient();
  return () => {
    clearStashedRecoveryKey();
    // A passkey made just now may already have settled the reminder.
    void client.invalidateQueries({ queryKey: keys.dashboard });
    onFinished();
  };
}

/**
 * Protect your account (DESIGN-PLAN 3.1), instead of a wall of recovery key.
 *
 * The easy way first: a passkey, so Face ID or a fingerprint gets you back in
 * on a new phone. The recovery key is the other way. Someone signing up has
 * to choose one: without email, an account with neither is lost with the
 * phone (SIGN-IN-PLAN decision 1). Someone who has just joined from an invite
 * came for the group, so they may say "Not now" (`canSkip`); Home then asks
 * them to back up until the server sees a way back (`server/way-back.ts`).
 *
 * A passkey the phone didn't save to an Apple or Google account stays on this
 * phone, so it's no way back on a new one. The phone says which as it's made,
 * and `onOnlyHere` then asks for the key as well.
 */
function ProtectStep({
  canSkip,
  onRecoveryKey,
  onOnlyHere,
  onFinished,
}: {
  canSkip: boolean;
  onRecoveryKey: () => void;
  onOnlyHere: () => void;
  onFinished: () => void;
}) {
  const toast = useToast();
  const finish = useLeaveSetup(onFinished);
  const [canPasskey, setCanPasskey] = React.useState<boolean | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    let alive = true;
    void hasPlatformAuthenticator()
      .catch(() => false)
      .then((available) => alive && setCanPasskey(available));
    return () => {
      alive = false;
    };
  }, []);

  const withPasskey = async () => {
    setBusy(true);
    try {
      const { backedUp } = await registerPasskey("This phone");
      haptic([10, 40, 10]);
      if (backedUp === false) {
        onOnlyHere();
        return;
      }
      toast({ tone: "success", title: "You can get back in with your face or fingerprint" });
      finish();
    } catch (error) {
      // The phone already holds this account's passkey: made a moment ago,
      // before the page was reloaded. Carry on from where that left off.
      const saved = (error as { name?: string })?.name === "InvalidStateError" ? await passkeySaved().catch(() => undefined) : undefined;
      if (saved === false) {
        onOnlyHere();
        return;
      }
      if (saved !== undefined) {
        toast({ tone: "success", title: "Face ID or fingerprint is already set up here" });
        finish();
        return;
      }
      if (!(error instanceof PasskeyCancelled)) {
        toast({
          tone: "error",
          title: "That didn\u2019t work",
          description: "Try again, or save a recovery key instead.",
        });
      }
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex flex-1 flex-col justify-center">
        <span className="flex size-12 items-center justify-center rounded-full bg-surface-2 text-text">
          <ShieldCheck className="size-6" strokeWidth={1.75} />
        </span>
        <h1 className="mt-5 text-heading font-semibold tracking-[-0.02em] text-text">Protect your account</h1>
        <p className="mt-2 text-body-lg leading-relaxed text-muted">
          {canPasskey === false
            ? "Divvy has no email or password. To get back in on a new phone, save a recovery key."
            : "Divvy has no email or password. To get back in on a new phone, use your face or fingerprint, or save a recovery key."}
        </p>
      </div>

      <div className="space-y-2 pt-8">
        {canPasskey ? (
          <Button variant="primary" size="lg" fullWidth loading={busy} onClick={() => void withPasskey()}>
            Use Face ID or fingerprint
          </Button>
        ) : null}
        <Button
          variant={canPasskey ? "secondary" : "primary"}
          size="lg"
          fullWidth
          onClick={onRecoveryKey}
        >
          {canPasskey === false ? "Save a recovery key" : "Save a recovery key instead"}
        </Button>
        {canSkip ? (
          <Button variant="ghost" size="md" fullWidth onClick={() => finish()}>
            Not now
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Whether this account's passkey reaches a new phone, as the server recorded
 * it: true when one is saved to an Apple or Google account, false when the
 * only ones are on their own phone, null when the phone never said.
 */
async function passkeySaved(): Promise<boolean | null> {
  const { passkeys } = await api.get<{ passkeys: { backedUp: boolean | null }[] }>("/api/identity/devices");
  if (passkeys.some((passkey) => passkey.backedUp === true)) return true;
  if (passkeys.some((passkey) => passkey.backedUp === false)) return false;
  return null;
}

/**
 * Face ID was set up, but the phone didn't save it to an Apple or Google
 * account (iCloud Keychain off, say), so it only works on this phone. Said
 * plainly, with the key as the way back on a new one. Someone signing up
 * can't skip it; someone who joined from an invite still can.
 */
function KeyTooStep({
  canSkip,
  onRecoveryKey,
  onFinished,
}: {
  canSkip: boolean;
  onRecoveryKey: () => void;
  onFinished: () => void;
}) {
  const finish = useLeaveSetup(onFinished);
  const title = React.useRef<HTMLHeadingElement>(null);

  // The button that was tapped has gone, so keyboard and screen reader users
  // carry on from here.
  React.useEffect(() => {
    title.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex flex-1 flex-col justify-center">
        <span className="flex size-12 items-center justify-center rounded-full bg-surface-2 text-text">
          <KeyRound className="size-6" strokeWidth={1.75} />
        </span>
        <h1
          ref={title}
          tabIndex={-1}
          className="mt-5 text-heading font-semibold tracking-[-0.02em] text-text outline-none"
        >
          Save a recovery key too
        </h1>
        <p className="mt-2 text-body-lg leading-relaxed text-muted">
          Face ID or fingerprint only works on this phone, because it wasn&rsquo;t saved to your
          Apple or Google account. To get back in on a new phone, you&rsquo;ll need a recovery key.
        </p>
      </div>

      <div className="space-y-2 pt-8">
        <Button variant="primary" size="lg" fullWidth onClick={onRecoveryKey}>
          Save a recovery key
        </Button>
        {canSkip ? (
          <Button variant="ghost" size="md" fullWidth onClick={() => finish()}>
            Not now
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function RecoveryStep({
  recoveryKey,
  onFinished,
}: {
  recoveryKey: string;
  onFinished: () => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [copied, setCopied] = React.useState(false);
  const [acknowledged, setAcknowledged] = React.useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(recoveryKey);
      setCopied(true);
      haptic([8, 30, 8]);
      toast({ tone: "success", title: "Copied" });
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Clipboard is blocked in some in-app browsers; the key is on screen and
      // selectable, so this is a degraded path rather than a failure.
      toast({
        tone: "info",
        title: "Couldn't copy",
        description: "Please copy it by hand or write it down.",
      });
    }
  };

  return (
    <div className="flex flex-1 flex-col">
      <div className="mb-6 mt-4 flex size-12 items-center justify-center rounded-[var(--radius-lg)] bg-warning-soft">
        <KeyRound className="size-6 text-text" />
      </div>

      <h1 className="text-display-sm font-semibold tracking-[-0.03em] text-text">
        Save your recovery key
      </h1>
      <p className="mt-2 text-subhead leading-relaxed text-muted">
        Divvy doesn&rsquo;t use passwords or email. If you lose this phone or get a
        new one, this key is the only way to get your account back.
      </p>

      <div className="mt-6 rounded-[var(--radius-lg)] border border-line bg-surface-2 p-4">
        <p
          className="select-all break-all font-mono text-body leading-relaxed text-text"
          // Selectable on purpose: this is the one string in the app a user
          // genuinely needs to copy by hand if the clipboard is unavailable.
          style={{ userSelect: "all", WebkitUserSelect: "all" }}
        >
          {recoveryKey}
        </p>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
        {/* "Start using Divvy" is this screen's one dark button, so this stays light. */}
        <ShareKeyButton
          recoveryKey={recoveryKey}
          variant="secondary"
          iconClassName="size-[18px]"
          className="min-[360px]:col-span-2"
        />
        <Button
          variant={copied ? "positive" : "secondary"}
          size="md"
          fullWidth
          onClick={() => void copy()}
          icon={copied ? <Check className="size-[18px]" /> : <Copy className="size-[18px]" />}
        >
          {copied ? "Copied" : "Copy key"}
        </Button>
        <Button
          variant="secondary"
          size="md"
          fullWidth
          onClick={() => saveRecoveryKeyFile(recoveryKey)}
          icon={<Download className="size-[18px]" strokeWidth={1.75} />}
        >
          Save as file
        </Button>
      </div>

      <div className="mt-6 flex gap-3 rounded-[var(--radius-md)] bg-warning-soft p-3.5">
        <TriangleAlert className="mt-0.5 size-[18px] shrink-0 text-warning" />
        <p className="text-body leading-relaxed text-text">
          Anyone with this key can open your account. Keep it somewhere private,
          like Notes or a password manager.
        </p>
      </div>

      <label className="mt-6 flex cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          checked={acknowledged}
          onChange={(event) => setAcknowledged(event.target.checked)}
          className="mt-0.5 size-5 shrink-0 accent-[var(--brand)]"
        />
        <span className="text-body-lg leading-snug text-text">
          I&rsquo;ve saved my key somewhere safe.
        </span>
      </label>

      <KeyboardPageFooter className="mt-auto pt-8">
        <Button
          variant="primary"
          size="lg"
          fullWidth
          disabled={!acknowledged}
          onClick={() => {
            haptic(10);
            // The stash exists only to survive an interrupted setup. Once the
            // key is confirmed saved, keeping it would be storing a live
            // credential for no remaining reason.
            clearStashedRecoveryKey();
            // Releasing the gate is what shows the app. The dashboard has very
            // likely loaded already - the cookie was set back at the profile
            // step - so this is usually just a refresh, but asking for it keeps
            // the first painted screen current rather than however stale.
            void client.invalidateQueries({ queryKey: keys.dashboard });
            onFinished();
          }}
        >
          Start using Divvy
        </Button>
      </KeyboardPageFooter>
    </div>
  );
}

// ---------------------------------------------------------------------------

interface SignInStepProps {
  onBack: () => void;
  onSignedIn: () => Promise<void>;
  onFriends: () => void;
}

function CodeStep({ onBack, onSignedIn, onFriends }: SignInStepProps) {
  const toast = useToast();
  const client = useQueryClient();
  const [code, setCode] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  const submit = async () => {
    if (!code.trim() || busy) return;
    setBusy(true);
    try {
      await claimSignInCode(code);
      await client.invalidateQueries();
      haptic([10, 40, 10]);
      toast({ tone: "success", title: "Welcome back" });
      await onSignedIn();
    } catch (error) {
      toast({
        tone: "error",
        title: "That code didn't work",
        description: error instanceof ApiError ? error.message : "Check it and try again.",
      });
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-1 flex-col">
      <button
        onClick={onBack}
        className="tap-44 relative -ml-1 mb-8 self-start py-2 text-body-lg font-semibold text-muted"
      >
        Back
      </button>

      <h1 className="text-display-sm font-semibold tracking-[-0.03em] text-text">
        Enter your sign-in code
      </h1>
      <p className="mt-2 text-subhead leading-relaxed text-muted">{SIGN_IN_CODE_HELP}</p>

      <input
        value={code}
        onChange={(event) => setCode(event.target.value)}
        onKeyDown={(event) => void (event.key === "Enter" && submit())}
        placeholder="k7fq-m2xp"
        aria-label="Your sign-in code"
        autoFocus
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="go"
        className="mt-7 h-14 w-full rounded-[var(--radius-md)] border border-field-edge bg-surface-2 px-4 text-center font-mono text-title-lg font-medium text-text outline-none transition placeholder:font-medium placeholder:text-subtle focus:ring-[1.5px] focus:ring-text"
      />
      <CantGetIn friends={onFriends} className="mt-2 self-start" />

      <KeyboardPageFooter className="mt-auto pt-8">
        <Button
          variant="primary"
          size="lg"
          fullWidth
          loading={busy}
          disabled={!code.trim()}
          onClick={() => void submit()}
        >
          Sign in
        </Button>
      </KeyboardPageFooter>
    </div>
  );
}

function RestoreStep({ onBack, onSignedIn, onFriends }: SignInStepProps) {
  const toast = useToast();
  const client = useQueryClient();
  const [key, setKey] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  const submit = async () => {
    if (!key.trim() || busy) return;
    setBusy(true);
    try {
      // Pasted from a note, the key may have words around it.
      await api.post("/api/identity/restore", { recoveryKey: findRecoveryKey(key) ?? key.trim() });
      await client.invalidateQueries();
      haptic([10, 40, 10]);
      toast({ tone: "success", title: "Welcome back" });
      await onSignedIn();
    } catch (error) {
      toast({
        tone: "error",
        title: "That key didn't work",
        description:
          error instanceof ApiError ? error.message : "Check it and try again.",
      });
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-1 flex-col">
      <button
        onClick={onBack}
        className="tap-44 relative -ml-1 mb-8 self-start py-2 text-body-lg font-semibold text-muted"
      >
        Back
      </button>

      <h1 className="text-display-sm font-semibold tracking-[-0.03em] text-text">
        Enter your recovery key
      </h1>
      <p className="mt-2 text-subhead leading-relaxed text-muted">
        Paste your key, or choose the file you saved it in. All your groups and
        expenses will come back.
      </p>

      {/* The saved file can be picked as well as pasted (RULES G4). */}
      <div className="mt-7">
        <KeyInput
          value={key}
          onChange={setKey}
          onSubmit={() => void submit()}
          label="Your recovery key"
          hideLabel
          autoFocus
        />
      </div>
      <p className="mt-2 text-caption leading-relaxed text-subtle">{LOST_KEY_HELP}</p>
      <CantGetIn friends={onFriends} className="mt-1 self-start" />

      <KeyboardPageFooter className="mt-auto pt-8">
        <Button
          variant="primary"
          size="lg"
          fullWidth
          loading={busy}
          disabled={!key.trim()}
          onClick={() => void submit()}
        >
          Get my account back
        </Button>
      </KeyboardPageFooter>
    </div>
  );
}

