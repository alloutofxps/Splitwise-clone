"use client";

import * as React from "react";
import { useMutation } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { Avatar } from "../ui/avatar";
import { Button, haptic } from "../ui/primitives";
import { Sheet } from "../ui/sheet";
import { useResetOnOpen } from "../ui/use-reset-on-open";
import { api, ApiError } from "@/lib/client/api";
import { isolate } from "@/lib/bidi";
import type { PersonDto } from "@/lib/types";

/**
 * "Help Sam get back in", on the phone of someone who shares a group with Sam
 * (FRIENDS-PLAN.md): who it's for, a warning to have spoken to them first, then
 * a code to read out. The rules, and the reasons it can say no, are the
 * server's (server/help.ts).
 *
 * The code has no Copy button. Passing it on by voice is the point: a message
 * from "Sam's new number" asking for a code is how people get scammed.
 */
export function HelpSheet({
  open,
  onClose,
  people,
}: {
  open: boolean;
  onClose: () => void;
  /** Who it could be for. With one, there's nothing to pick. */
  people: PersonDto[];
}) {
  const [picked, setPicked] = React.useState<PersonDto | null>(null);
  const [expired, setExpired] = React.useState(false);
  const person = people.length === 1 ? people[0] : picked;

  const make = useMutation({
    mutationFn: (personId: string) =>
      api.post<{ code: string; expiresInSeconds: number }>("/api/help/codes", { personId }),
    onSuccess: () => {
      haptic();
      setExpired(false);
    },
  });
  const made = make.data;
  React.useEffect(() => {
    if (!made) return;
    const timer = window.setTimeout(() => setExpired(true), made.expiresInSeconds * 1000);
    return () => window.clearTimeout(timer);
  }, [made]);

  // The button that moved things on is gone, so the keyboard and the screen
  // reader go to what replaced it. Not as it opens: the panel sees to that.
  const step = !person ? "pick" : expired ? "expired" : made ? "code" : "warning";
  const start = React.useRef<HTMLParagraphElement>(null);
  const shownStep = React.useRef(step);
  React.useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    start.current?.focus({ preventScroll: true });
  }, [step]);

  // An old code never shows again: opening this again starts from the warning.
  useResetOnOpen(open, () => {
    setPicked(null);
    setExpired(false);
    make.reset();
  });

  if (!person) {
    return (
      <Sheet open={open} onClose={onClose} title="Who needs help?">
        <div className="px-5 pb-6">
          <p className="mb-4 text-subhead leading-relaxed text-muted">
            Pick the person who can&rsquo;t get into Divvy.
          </p>
          <ul className="space-y-1.5">
            {people.map((each) => (
              <li key={each.id}>
                <button
                  onClick={() => {
                    haptic();
                    setPicked(each);
                  }}
                  className="flex w-full items-center gap-3 rounded-[var(--radius-md)] border border-[var(--card-border)] bg-surface px-3 py-2.5 text-left transition active:opacity-70 active:bg-surface-2"
                >
                  <Avatar person={each} size="sm" />
                  <span dir="auto" className="min-w-0 flex-1 truncate text-left text-body-lg font-semibold text-text">
                    {each.displayName}
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-subtle" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      </Sheet>
    );
  }

  const name = isolate(person.displayName);
  const error = make.error
    ? make.error instanceof ApiError && !make.error.isOffline
      ? make.error.message
      : "You’re offline. Try again when you’re back online."
    : null;

  return (
    <Sheet open={open} onClose={onClose} title={`Help ${name} get back in`}>
      {step === "code" && made ? (
        <div className="space-y-4 px-5 pb-8">
          <p className="text-subhead leading-relaxed text-muted">
            Read this code to {name}. It works once, for the next 15 minutes.
          </p>
          <p
            ref={start}
            tabIndex={-1}
            className="rounded-[var(--radius-md)] bg-surface-2 px-4 py-5 text-center font-mono text-title-lg font-medium text-text outline-none"
          >
            <span aria-hidden>{made.code}</span>
            {/* Digit by digit, with a pause after every three. */}
            <span className="sr-only">
              The code is {made.code.split(" ").map((three) => three.split("").join(" ")).join(", ")}
            </span>
          </p>
          <p className="text-caption leading-relaxed text-subtle">
            They type it on their new phone. Any device they&rsquo;re still signed in on will be told.
          </p>
        </div>
      ) : (
        <div className="space-y-4 px-5 pb-8">
          <p ref={start} tabIndex={-1} className="text-subhead leading-relaxed text-text outline-none">
            {expired ? <span className="mb-2 block font-semibold">That code has run out.</span> : null}
            Only do this if you&rsquo;ve spoken to {name} yourself, on a call or in person, and they&rsquo;ve
            lost every way into Divvy.
          </p>
          <p className="text-subhead leading-relaxed text-muted">
            A message from a new number isn&rsquo;t enough. That&rsquo;s a common scam.
          </p>
          {error ? (
            <p role="alert" className="text-body leading-relaxed text-danger">
              {error}
            </p>
          ) : null}
          <Button variant="primary" size="lg" fullWidth loading={make.isPending} onClick={() => make.mutate(person.id)}>
            {expired ? "Make a new code" : "I’ve spoken to them"}
          </Button>
        </div>
      )}
    </Sheet>
  );
}
