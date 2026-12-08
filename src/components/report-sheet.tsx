"use client";

import * as React from "react";
import { ChevronRight, Users } from "lucide-react";
import { Sheet } from "./ui/sheet";
import { Button, haptic } from "./ui/primitives";
import { useToast } from "./ui/toast";
import { useResetOnOpen } from "./ui/use-reset-on-open";
import { api, ApiError } from "@/lib/client/api";

/**
 * "Something wrong?": a few words to whoever runs Divvy, without having to know
 * how to reach them. Works signed out, because not getting in is often the
 * problem.
 *
 * With `cantGetIn` it's "I can't get in" on the sign-in screens: someone with
 * no key, no passkey and no signed-in device asks whoever runs Divvy to let
 * them back in (SIGN-IN-PLAN decision 3), so it asks how to reach them. Friends
 * can do it too (`onFriends`, FRIENDS-PLAN.md), which comes first.
 */
export function ReportSheet({
  open,
  onClose,
  cantGetIn = false,
  onFriends,
}: {
  open: boolean;
  onClose: () => void;
  cantGetIn?: boolean;
  onFriends?: () => void;
}) {
  const toast = useToast();
  const [text, setText] = React.useState("");
  const [sending, setSending] = React.useState(false);

  useResetOnOpen(open, () => {
    setText("");
    setSending(false);
  });

  const send = async () => {
    if (!text.trim() || sending) return;
    setSending(true);
    try {
      await api.post("/api/reports", {
        text,
        path: window.location.pathname.slice(0, 200),
        build: process.env.NEXT_PUBLIC_BUILD_ID,
        ...(cantGetIn ? { cantGetIn: true } : {}),
      });
      haptic([8, 30, 8]);
      toast({ tone: "success", title: cantGetIn ? "Sent. They\u2019ll be in touch." : "Sent. Thank you." });
      onClose();
    } catch (error) {
      toast({
        tone: "error",
        title: "Couldn't send it",
        description: error instanceof ApiError ? error.message : "Please try again in a moment.",
      });
      setSending(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={cantGetIn ? "Can\u2019t get in?" : "Something wrong?"}
      footer={
        <Button variant="primary" size="lg" fullWidth loading={sending} disabled={!text.trim()} onClick={() => void send()}>
          Send
        </Button>
      }
    >
      <div className="px-5 pb-6">
        {cantGetIn ? (
          <div className="mb-5 space-y-2 text-body leading-relaxed text-muted">
            <p>
              Still signed in on another phone or computer? Get a sign-in code there, under You, Your devices, Add
              another device.
            </p>
            {onFriends ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    haptic();
                    onFriends();
                  }}
                  className="my-4 flex w-full items-center gap-3 rounded-[var(--radius-md)] border border-[var(--card-border)] bg-surface px-3.5 py-3 text-left transition active:opacity-70 hover:bg-surface-2"
                >
                  <Users className="size-[18px] shrink-0 text-muted" strokeWidth={1.75} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-body-lg font-semibold text-text">Get back in with friends</span>
                    <span className="mt-0.5 block text-caption leading-snug text-muted">
                      People in your groups read you a code
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-subtle" />
                </button>
                <p>
                  Or write to the people who run Divvy. They can let you back in once they&rsquo;ve checked it&rsquo;s
                  you.
                </p>
              </>
            ) : (
              <p>If not, the people who run Divvy can let you back in once they&rsquo;ve checked it&rsquo;s you.</p>
            )}
          </div>
        ) : null}
        <label className="block">
          <span className="mb-1.5 block text-body font-semibold text-muted">
            {cantGetIn ? "Your name, and how to reach you" : "What happened?"}
          </span>
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value.slice(0, 2000))}
            rows={5}
            // The words above come first: the keyboard would cover them.
            autoFocus={!cantGetIn}
            placeholder={cantGetIn ? "I\u2019m Sam from the Lisbon trip. Text me on\u2026" : "I tapped the invite link and\u2026"}
            className="w-full resize-none rounded-[var(--radius-md)] border border-field-edge bg-surface-2 p-4 text-input text-text outline-none transition placeholder:text-subtle focus:ring-[1.5px] focus:ring-text"
          />
        </label>
        <p className="mt-2 text-caption leading-relaxed text-subtle">
          It goes to the people who run Divvy, with the screen you&rsquo;re on, the version of Divvy and your type
          of phone, and your name if you&rsquo;re signed in. Don&rsquo;t include your recovery key.
        </p>
      </div>
    </Sheet>
  );
}
