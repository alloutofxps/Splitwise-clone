"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, UserCheck } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button, Skeleton, cn, haptic } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { Wordmark } from "@/components/app-shell";
import { api, ApiError } from "@/lib/client/api";
import { colorForName, hueVar, initials } from "@/lib/avatar";
import { normalizeInviteCode } from "@/lib/invite-code";
import { askHowToProtectFirst, stashRecoveryKey } from "@/lib/client/recovery";
import type { MeDto, PersonDto } from "@/lib/types";
import { isolate } from "@/lib/bidi";
import { KeyboardPage, KeyboardPageFooter } from "@/components/ui/keyboard-page";
import { AlreadyHaveDivvy } from "@/components/identity/already-have-divvy";
import { PASSKEY_AUTOFILL, usePasskeyAutofill } from "@/components/identity/passkey-autofill";
import { InAppBrowserNotice } from "@/components/in-app-browser-notice";

interface GroupPreview {
  kind: "group";
  group: {
    id: string;
    name: string;
    emoji: string;
    currency: string;
    memberCount: number;
    expenseCount: number;
    members: PersonDto[];
    unclaimedMembers: PersonDto[];
  };
}

interface PersonPreview {
  kind: "person";
  person: PersonDto;
}

/**
 * The invite landing page.
 *
 * Somebody tapped a link in a group chat. They may have the app set up, or this
 * may be the very first thing they ever see of it — so this page handles both
 * without a redirect, and shows what they are joining *before* asking for
 * anything. Seeing "Lisbon 2026 · 4 people · 23 expenses" first is what makes
 * typing your name feel reasonable rather than like a sign-up wall.
 *
 * Someone not signed in here may still have an account: a link opens in the
 * browser even with Divvy on the home screen. So they're asked which they are
 * before being asked for a name, which is how a second account got made.
 */
export default function JoinPage() {
  const params = useParams<{ code: string }>();
  const router = useRouter();
  const toast = useToast();
  const client = useQueryClient();

  const code = normalizeInviteCode(params.code ?? "");

  const [preview, setPreview] = React.useState<GroupPreview | PersonPreview | null>(null);
  const [me, setMe] = React.useState<MeDto | null | undefined>(undefined);
  const [error, setError] = React.useState<string | null>(null);
  const [claimId, setClaimId] = React.useState<string | null>(null);
  const [joining, setJoining] = React.useState(false);
  const [name, setName] = React.useState("");
  const nameField = React.useRef<HTMLInputElement>(null);
  // For someone not signed in: which they said they are, once they've said.
  const [arrival, setArrival] = React.useState<"new" | "existing" | null>(null);
  const [signedInHere, setSignedInHere] = React.useState(false);
  const joinButton = React.useRef<HTMLButtonElement>(null);

  // Load the invite and the viewer's identity together: which of the two paths
  // this page takes depends on both.
  React.useEffect(() => {
    let cancelled = false;

    // Both branches settle inside, so nothing is left to reject; `void` says
    // the promise is deliberately unheld rather than forgotten.
    void Promise.all([
      api
        .get<GroupPreview | PersonPreview>(`/api/invite/${encodeURIComponent(code)}`)
        .catch((caught: unknown) => {
          if (!cancelled) {
            setError(
              caught instanceof ApiError ? caught.message : "That invite link doesn't work.",
            );
          }
          return null;
        }),
      api
        .get<{ me: MeDto }>("/api/identity")
        .then((result) => result.me)
        .catch(() => null),
    ]).then(([invite, identity]) => {
      if (cancelled) return;
      setPreview(invite);
      setMe(identity);
    });

    return () => {
      cancelled = true;
    };
  }, [code]);

  /*
   * Ready to type a name once they've said they're new, without scrolling to
   * it. Not when there are names to pick from, which come before typing one
   * (picking one fills it in).
   */
  const pickFirst = preview?.kind === "group" && preview.group.unclaimedMembers.length > 0;
  const typeFirst = Boolean(preview) && me === null && arrival === "new" && !pickFirst;
  React.useEffect(() => {
    if (typeFirst) nameField.current?.focus({ preventScroll: true });
  }, [typeFirst]);

  // Signing in took away the button they tapped: Join is what's next.
  React.useEffect(() => {
    if (signedInHere) joinButton.current?.focus({ preventScroll: true });
  }, [signedInHere]);

  /*
   * Someone who said they're new, but whose phone holds a Divvy passkey (Face
   * ID that came across with iCloud or Google), is offered it above the
   * keyboard in the name box (RULES G5). Picking it signs them in, as "I
   * already use Divvy" would have, and they join as themselves.
   */
  const autofill = usePasskeyAutofill(Boolean(preview) && me === null && arrival === "new", (signedIn) => {
    haptic([10, 40, 10]);
    toast({ tone: "success", title: "Welcome back" });
    setMe(signedIn);
    setSignedInHere(true);
  });

  const join = async (claim?: string | null) => {
    setJoining(true);
    try {
      const result = await api.post<{ kind: string; groupId?: string }>(
        `/api/invite/${encodeURIComponent(code)}/join`,
        { claimPersonId: claim ?? undefined },
      );
      await client.invalidateQueries();
      haptic([8, 30, 8]);
      if (result.kind === "group" && result.groupId) {
        router.push(`/groups/${result.groupId}`);
      } else {
        router.push("/friends");
      }
    } catch (caught) {
      toast({
        tone: "error",
        title: "Couldn't join",
        description: caught instanceof ApiError ? caught.message : undefined,
      });
      setJoining(false);
    }
  };

  /** New arrival: create the identity, then redeem the code in one go. */
  const createAndJoin = async () => {
    if (!name.trim() || autofill.signingIn) return;
    // A new account from here on, so a passkey picked now would sign in to
    // a different one.
    autofill.stop();
    setJoining(true);
    try {
      const created = await api.post<{ me: MeDto; recoveryKey: string }>("/api/identity", {
        displayName: name.trim(),
        avatarColor: colorForName(name),
      });
      // The account exists from here on, and this key is the only copy. Kept
      // for the next screen, which the app shows on arriving in the group:
      // how to get back in if this browser forgets you. Home's reminder, which
      // the server decides, stays until that's done.
      stashRecoveryKey(created.recoveryKey);
      askHowToProtectFirst();
      // If joining fails below, trying again must not make a second account.
      setMe(created.me);
      // Claiming a placeholder happens on the join itself, which checks the
      // invite code is still live; the placeholder's history is merged into
      // the account that was just created.
      await join(claimId);
    } catch (caught) {
      toast({
        tone: "error",
        title: "Something went wrong",
        description: caught instanceof ApiError ? caught.message : undefined,
      });
      setJoining(false);
    }
  };

  if (me === undefined) {
    return (
      <div className="mx-auto w-full max-w-[440px] px-6 pt-16">
        <Skeleton className="h-8 w-32" />
        <Skeleton className="mt-6 h-32 w-full rounded-[var(--radius-xl)]" />
      </div>
    );
  }

  if (error || !preview) {
    return (
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-[440px] flex-col justify-center px-6 text-center">
        <Wordmark className="mb-8 justify-center" />
        <p className="text-title-lg font-semibold text-text">This invite doesn&rsquo;t work</p>
        <p className="mt-2 text-body-lg leading-relaxed text-muted">
          {error ?? "The group may have a new code, or it may have been deleted. Ask the person who sent it for a new link."}
        </p>
        <Button variant="primary" className="mt-6" onClick={() => router.push("/")}>
          Open Divvy
        </Button>
      </div>
    );
  }

  const pageClass =
    "mx-auto flex min-h-[100dvh] w-full max-w-[440px] flex-col px-6 pt-[max(2.5rem,var(--top-safe))]";

  const invitedTo = (
    <>
      {me ? null : <InAppBrowserNotice className="mb-5" />}
      <p className="text-body font-medium text-subtle">
        You&rsquo;ve been invited to
      </p>

      {preview.kind === "group" ? (
        <>
          <h1 className="mt-2 flex items-center gap-2.5 text-display font-semibold leading-tight tracking-[-0.03em] text-text">
            <span>{preview.group.emoji}</span>
            <span dir="auto" className="min-w-0 break-words text-left">{preview.group.name}</span>
          </h1>
          <p className="mt-2 text-subhead text-muted">
            {preview.group.memberCount}{" "}
            {preview.group.memberCount === 1 ? "person" : "people"} ·{" "}
            {preview.group.expenseCount}{" "}
            {preview.group.expenseCount === 1 ? "expense" : "expenses"} · uses{" "}
            {preview.group.currency}
          </p>

          {me || arrival !== "existing" ? (
            <ul className="mt-5 flex flex-wrap gap-2">
              {preview.group.members.map((member) => (
                <li
                  key={member.id}
                  className="flex items-center gap-2 rounded-full bg-surface-2 py-1.5 pl-1.5 pr-3"
                >
                  <Avatar person={member} size="xs" />
                  <span dir="auto" className="text-body font-semibold text-text">
                    {member.displayName}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : (
        <>
          <h1 dir="auto" className="mt-2 text-left text-display font-semibold leading-tight tracking-[-0.03em] text-text">
            {preview.person.displayName}
          </h1>
          <p className="mt-2 text-subhead text-muted">
            Add them to split things between just the two of you.
          </p>
          {me || arrival !== "existing" ? (
            <div className="mt-5">
              <Avatar person={preview.person} size="xl" />
            </div>
          ) : null}
        </>
      )}
    </>
  );

  if (!me && arrival === "existing") {
    return (
      <KeyboardPage className={pageClass}>
        <Wordmark className="mb-8" />
        <AlreadyHaveDivvy
          code={code}
          onNew={() => setArrival("new")}
          onSignedIn={(signedIn) => {
            setMe(signedIn);
            setSignedInHere(true);
          }}
        >
          {invitedTo}
        </AlreadyHaveDivvy>
      </KeyboardPage>
    );
  }

  return (
    <KeyboardPage className={pageClass}>
      <Wordmark className="mb-8" />

      <div className="flex flex-1 flex-col">
        {invitedTo}

        {/* Placeholder claiming ------------------------------------------- */}
        {(me || arrival === "new") && preview.kind === "group" && preview.group.unclaimedMembers.length > 0 ? (
          <div className="mt-7 rounded-[var(--radius-lg)] border border-[var(--card-border)] bg-surface shadow-card p-4">
            <p className="flex items-center gap-1.5 text-body-lg font-semibold text-text">
              <UserCheck className="size-4 text-brand" />
              Which one are you?
            </p>
            <p className="mt-1 text-body leading-relaxed text-muted">
              Someone in the group added these names. If one is you, pick it and
              its expenses become yours.
            </p>

            <ul className="mt-3 space-y-1.5">
              {preview.group.unclaimedMembers.map((member) => (
                <li key={member.id}>
                  <button
                    onClick={() => {
                      haptic();
                      setClaimId(claimId === member.id ? null : member.id);
                      if (claimId !== member.id && !name) setName(member.displayName);
                    }}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-[var(--radius-md)] border px-3 py-2.5 text-left transition active:opacity-70",
                      claimId === member.id
                        ? "border-brand bg-brand-soft"
                        : "border-line bg-surface-2",
                    )}
                  >
                    <Avatar person={member} size="sm" />
                    <span dir="auto" className="flex-1 truncate text-left text-body-lg font-semibold text-text">
                      {member.displayName}
                    </span>
                    <span
                      className={cn(
                        "size-5 shrink-0 rounded-full border-2 transition",
                        claimId === member.id ? "border-brand bg-brand" : "border-line-strong",
                      )}
                    />
                  </button>
                </li>
              ))}
            </ul>

            <button
              onClick={() => {
                haptic();
                setClaimId(null);
              }}
              className="tap-44 relative mt-2.5 w-full py-1.5 text-body font-semibold text-muted"
            >
              None of these, I&rsquo;m new
            </button>
          </div>
        ) : null}

        {/* Name, only for a brand-new arrival ------------------------------ */}
        {!me && arrival === "new" ? (
          <div className="mt-7">
            <label className="block">
              <span className="mb-1.5 block text-body font-semibold text-muted">
                Your name
              </span>
              <div className="flex items-center gap-3">
                <span
                  className="flex size-12 shrink-0 items-center justify-center rounded-full text-title font-semibold text-[var(--on-person)] transition-colors duration-300"
                  style={{ background: hueVar(colorForName(name || "divvy")) }}
                >
                  {name.trim() ? initials(name) : "?"}
                </span>
                <input
                  dir="auto"
                  value={name}
                  onChange={(event) => setName(event.target.value.slice(0, 60))}
                  onKeyDown={(event) => void (event.key === "Enter" && createAndJoin())}
                  ref={nameField}
                  placeholder="Priya"
                  // Has the phone offer a Divvy passkey above the keyboard
                  // (usePasskeyAutofill).
                  autoComplete={PASSKEY_AUTOFILL}
                  enterKeyHint="go"
                  className="h-12 min-w-0 flex-1 rounded-[var(--radius-md)] border border-field-edge bg-surface-2 px-4 text-input font-medium text-text outline-none transition placeholder:text-subtle focus:ring-[1.5px] focus:ring-text"
                />
              </div>
            </label>
            <p className="mt-2 text-caption leading-relaxed text-subtle">
              No email or password needed. Next you&rsquo;ll choose how to get back in
              if you change phones.
            </p>
            <Button variant="ghost" size="md" fullWidth className="mt-2" onClick={() => setArrival("existing")}>
              I already use Divvy
            </Button>
          </div>
        ) : null}
      </div>

      {/* Pinned: the button is what this page is for, and a list of names to
          claim can push it below the first screen. */}
      <KeyboardPageFooter className="pt-5" pinned>
        {!me && arrival === null ? (
          <div className="space-y-2">
            <p className="pb-1 text-center text-body text-muted">Have you used Divvy before?</p>
            <Button variant="primary" size="lg" fullWidth onClick={() => setArrival("new")}>
              I&rsquo;m new to Divvy
            </Button>
            <Button variant="secondary" size="lg" fullWidth onClick={() => setArrival("existing")}>
              I already use Divvy
            </Button>
          </div>
        ) : (
        <Button
          ref={joinButton}
          variant="primary"
          size="lg"
          fullWidth
          // Busy, too, while a passkey picked above the keyboard is checked.
          loading={joining || autofill.signingIn}
          disabled={!me && !name.trim()}
          onClick={() => void (me ? join(claimId) : createAndJoin())}
        >
          {preview.kind === "group"
            ? claimId
              ? `Join as ${isolate(preview.group.unclaimedMembers.find((m) => m.id === claimId)?.displayName ?? "")}`
              : `Join ${isolate(preview.group.name)}`
            : `Add ${isolate(preview.person.displayName)}`}
          <ArrowRight className="size-[18px]" />
        </Button>
        )}

        {me ? (
          <p className="mt-3 text-center text-caption text-subtle">
            Joining as <bdi>{me.displayName}</bdi>
          </p>
        ) : null}
      </KeyboardPageFooter>
    </KeyboardPage>
  );
}
