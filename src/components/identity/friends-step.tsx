"use client";

import * as React from "react";
import { Clock, ShieldAlert } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, haptic } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { KeyboardPageFooter } from "@/components/ui/keyboard-page";
import { InAppBrowserNotice } from "@/components/in-app-browser-notice";
import { api, ApiError } from "@/lib/client/api";
import { openedFromHomeScreen } from "@/lib/client/home-screen";
import { forgetHelpSecret, helpSecret, keepHelpSecret } from "@/lib/client/returning";
import { normalizeHelpCode } from "@/lib/invite-code";
import { isolate } from "@/lib/bidi";
import type { HelpStateDto, MeDto } from "@/lib/types";
import { CantGetIn } from "./cant-get-in";

/** How often a wait on screen asks whether it's over, or has been stopped. */
const ASK_EVERY_MS = 30_000;

/**
 * "Get back in with friends", on the phone of someone who has lost every other
 * way into Divvy (FRIENDS-PLAN.md): the codes their friends read out, the wait,
 * then signing in by itself. The rules are the server's (server/help.ts).
 *
 * The request's secret stays in this browser, so setup opens here again for as
 * long as there is one (onboarding.tsx). What's shown is always the server's
 * answer, never this phone's clock.
 */
export function FriendsStep({ onBack, onSignedIn }: { onBack: () => void; onSignedIn: () => Promise<void> }) {
  const toast = useToast();
  const client = useQueryClient();
  const [secret, setSecret] = React.useState(helpSecret);
  const [code, setCode] = React.useState("");

  const stateKey = (of: string | null) => ["help-request", of];
  const request = useQuery({
    queryKey: stateKey(secret),
    queryFn: async () => (await api.post<{ state: HelpStateDto }>("/api/help/requests/state", { secret })).state,
    enabled: secret !== null,
    refetchInterval: ASK_EVERY_MS,
  });

  const typed = useMutation({
    mutationFn: () =>
      api.post<{ state: HelpStateDto; secret?: string }>("/api/help/requests", {
        code: normalizeHelpCode(code),
        secret: secret ?? undefined,
      }),
    onSuccess: (result) => {
      haptic([8, 30, 8]);
      // A new one with the first code. The second carries on with the same.
      const current = result.secret ?? secret;
      if (result.secret) keepHelpSecret(result.secret);
      client.setQueryData(stateKey(current), result.state);
      setSecret(current);
      setCode("");
    },
  });

  const claim = useMutation({
    mutationFn: () => api.post<{ me: MeDto }>("/api/help/requests/claim", { secret }),
    onSuccess: async () => {
      forgetHelpSecret();
      await client.invalidateQueries();
      haptic([10, 40, 10]);
      toast({ tone: "success", title: "Welcome back" });
      await onSignedIn();
    },
    // It may have been stopped a moment ago, which the server now says.
    onError: () => void request.refetch(),
  });

  const gone = request.error instanceof ApiError && request.error.status === 404;
  const status = gone ? "over" : request.data?.status;
  const ended = status === "over" || status === "done";
  const signingIn = status === "ready" || claim.isPending || claim.isSuccess;
  const view = signingIn
    ? "signing-in"
    : status === "waiting" || status === "stopped" || status === "second"
      ? status
      : secret !== null && !ended
        ? "checking"
        : "first";

  // Signs in by itself, once. After a failure it's the button's turn.
  const tried = React.useRef(false);
  const { mutate: signIn } = claim;
  React.useEffect(() => {
    if (status !== "ready" || tried.current) return;
    tried.current = true;
    signIn();
  }, [status, signIn]);

  // Said once. The next time Divvy opens, it starts at the welcome screen.
  const finished = ended || status === "stopped";
  React.useEffect(() => {
    if (finished) forgetHelpSecret();
  }, [finished]);

  // What was tapped has gone, so the keyboard and the screen reader carry on
  // from the new heading.
  const title = React.useRef<HTMLHeadingElement>(null);
  React.useEffect(() => {
    title.current?.focus({ preventScroll: true });
  }, [view]);

  const heading = (words: string) => (
    <h1 ref={title} tabIndex={-1} className="text-display-sm font-semibold tracking-[-0.03em] text-text outline-none">
      {words}
    </h1>
  );
  const back = (
    <button onClick={onBack} className="tap-44 relative -ml-1 mb-8 self-start py-2 text-body-lg font-semibold text-muted">
      Back
    </button>
  );

  if (view === "first" || view === "second") {
    const ready = normalizeHelpCode(code).length >= 9;
    const submit = () => {
      if (ready && !typed.isPending) typed.mutate();
    };
    return (
      <div className="flex flex-1 flex-col">
        {back}
        {heading(view === "second" ? "Now one more code" : "Get back in with friends")}
        {view === "second" && request.data ? (
          <p className="mt-2 text-subhead leading-relaxed text-muted">
            That was {isolate(request.data.helpers[0])}&rsquo;s code. Call someone else from your groups and ask them
            to do the same. You have until {clock(request.data.expiresAt)}.
          </p>
        ) : (
          <>
            {ended ? (
              <p className="mt-2 text-subhead font-medium leading-relaxed text-text">
                Your last try has ended. To start again, ask for a new code.
              </p>
            ) : null}
            <p className="mt-2 text-subhead leading-relaxed text-muted">
              Call someone who&rsquo;s been in a group with you for at least 30 days. Ask them to open that
              group&rsquo;s settings in Divvy and tap Help someone get back in. They&rsquo;ll read you a code.
            </p>
          </>
        )}
        <InAppBrowserNotice className="mt-4" />

        {/* No cursor in it yet: there's a call to make first, and the keyboard
            would cover what to ask for. */}
        <input
          value={code}
          onChange={(event) => {
            setCode(event.target.value);
            if (typed.error) typed.reset();
          }}
          onKeyDown={(event) => void (event.key === "Enter" && submit())}
          placeholder="482 719 356"
          aria-label="The code they read you"
          aria-describedby={typed.error ? "help-code-problem" : undefined}
          inputMode="numeric"
          autoComplete="off"
          enterKeyHint="go"
          className="mt-7 h-14 w-full rounded-[var(--radius-md)] border border-field-edge bg-surface-2 px-4 text-center font-mono text-title-lg font-medium text-text outline-none transition placeholder:font-medium placeholder:text-subtle focus:ring-[1.5px] focus:ring-text"
        />
        <p id="help-code-problem" role="alert" className="mt-2 text-body leading-relaxed text-danger empty:hidden">
          {typed.error ? problem(typed.error) : null}
        </p>
        {view === "first" ? (
          <p className="mt-2 text-caption leading-relaxed text-subtle">
            You&rsquo;ll usually need codes from two people.
          </p>
        ) : null}
        <CantGetIn friends={false} className="mt-1 self-start">
          Nobody to call? Write to us
        </CantGetIn>

        <KeyboardPageFooter className="mt-auto pt-8">
          <Button variant="primary" size="lg" fullWidth loading={typed.isPending} disabled={!ready} onClick={submit}>
            Continue
          </Button>
        </KeyboardPageFooter>
      </div>
    );
  }

  if (view === "waiting" && request.data?.readyAt) {
    const { helpers, readyAt, expiresAt } = request.data;
    return (
      <div className="flex flex-1 flex-col">
        {back}
        <StepIcon icon={Clock} />
        {heading(`You can get in at ${clock(readyAt)}`)}
        <div className="mt-2 space-y-3 text-subhead leading-relaxed text-muted">
          <p>
            {helpers.length > 1
              ? `${isolate(helpers[0])} and ${isolate(helpers[1])} have helped.`
              : `${isolate(helpers[0])} has helped. With only one person to help, the wait is 24 hours.`}
          </p>
          <p className="text-text">
            {openedFromHomeScreen()
              ? "Open Divvy from your home screen then, and you’ll be signed in."
              : "Open Divvy in this browser then, and you’ll be signed in."}{" "}
            You can close it until then.
          </p>
          <p>You have until {clock(expiresAt)}. After that you&rsquo;ll need new codes.</p>
          <p>If you&rsquo;re still signed in on another device, it&rsquo;s been told and can stop this.</p>
        </div>
      </div>
    );
  }

  if (view === "stopped") {
    return (
      <div className="flex flex-1 flex-col">
        {back}
        <StepIcon icon={ShieldAlert} />
        {heading("One of your devices stopped this")}
        <div className="mt-2 space-y-3 text-subhead leading-relaxed text-muted">
          <p>If that wasn&rsquo;t you, someone else may have that device.</p>
          <p>
            Friends can&rsquo;t help for the next 7 days, but the people who run Divvy can still let you back in.
          </p>
        </div>
        <CantGetIn friends={false} className="mt-3 self-start">
          Write to them
        </CantGetIn>
      </div>
    );
  }

  // Asking how it's going, or signing in.
  const failed = signingIn ? claim.error : request.error;
  const offline = request.fetchStatus === "paused";
  return (
    <div className="flex flex-1 flex-col">
      {back}
      {heading(signingIn ? (failed ? "Couldn’t sign you in" : "Signing you in") : "Get back in with friends")}
      <p role="status" className="mt-2 text-subhead leading-relaxed text-muted">
        {failed ? problem(failed) : offline ? OFFLINE : signingIn ? null : "Checking how it’s going."}
      </p>
      {failed ? (
        <KeyboardPageFooter className="mt-auto pt-8">
          <Button
            variant="primary"
            size="lg"
            fullWidth
            loading={claim.isPending || request.isFetching}
            onClick={() => (signingIn ? signIn() : void request.refetch())}
          >
            Try again
          </Button>
        </KeyboardPageFooter>
      ) : null}
    </div>
  );
}

const OFFLINE = "You’re offline. Try again when you’re back online.";

function problem(error: Error): string {
  if (!(error instanceof ApiError)) return "Something went wrong. Try again in a moment.";
  return error.isOffline ? OFFLINE : error.message;
}

/** "16:40", "16:40 tomorrow" or "16:40 on Thursday". Never more than two days off. */
function clock(iso: string): string {
  const when = new Date(iso);
  // "3:18 pm" stays on one line.
  const time = when.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).replace(/ /g, "\u00a0");
  const tomorrow = new Date();
  if (when.toDateString() === tomorrow.toDateString()) return time;
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (when.toDateString() === tomorrow.toDateString()) return `${time} tomorrow`;
  return `${time} on ${when.toLocaleDateString(undefined, { weekday: "long" })}`;
}

function StepIcon({ icon: Icon }: { icon: typeof Clock }) {
  return (
    <span className="mb-5 flex size-12 items-center justify-center rounded-full bg-surface-2 text-text">
      <Icon className="size-6" strokeWidth={1.75} />
    </span>
  );
}
