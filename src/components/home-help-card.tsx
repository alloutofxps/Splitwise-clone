"use client";

import * as React from "react";
import { ShieldAlert } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, haptic } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/client/api";
import { keys } from "@/lib/client/queries";
import { readStored, removeStored, writeStored } from "@/lib/client/storage";
import { isolate } from "@/lib/bidi";
import { soonTime } from "@/lib/soon";
import type { DashboardDto } from "@/lib/types";

/** The request this device said "That's me" to. */
const THATS_ME = "divvy-help-thats-me";

/**
 * At the top of Home, on every device signed in to an account that friends are
 * helping someone into (FRIENDS-PLAN.md). It's how the real owner says no, so
 * "Stop it" asks nothing first. "That's me" only hides it, on this device.
 */
export function HomeHelpCard({ request }: { request: NonNullable<DashboardDto["helpRequest"]> }) {
  const toast = useToast();
  const client = useQueryClient();
  const [hidden, setHidden] = React.useState(() => readStored(THATS_ME));
  const [openedAt] = React.useState(() => Date.now());
  const who = request.helpers.map(isolate).join(" and ");

  const stop = useMutation({
    mutationFn: () => api.post<{ stopped: boolean }>("/api/help/stop"),
    onSuccess: async ({ stopped }) => {
      haptic([10, 40, 10]);
      toast(
        stopped
          ? {
              tone: "success",
              title: "Stopped. They can’t sign in.",
              description: `Call ${who} and say it wasn’t you.`,
              duration: 10_000,
            }
          : {
              tone: "info",
              title: "It’s already over",
              description: "Look in You, Your devices, and remove any you don’t know.",
              duration: 10_000,
            },
      );
      await client.invalidateQueries({ queryKey: keys.dashboard });
    },
    onError: (error) =>
      toast({
        tone: "error",
        title: "Couldn’t stop it",
        description:
          error instanceof ApiError && !error.isOffline ? error.message : "You’re offline. Try again when you’re back online.",
      }),
  });

  // A copy kept for offline use can be days old.
  if (hidden === request.id || Date.parse(request.expiresAt) <= openedAt) return null;

  const thatsMe = () => {
    haptic();
    writeStored(THATS_ME, request.id);
    setHidden(request.id);
    toast({
      tone: "info",
      title: "Hidden on this device",
      action: {
        label: "Undo",
        onClick: () => {
          removeStored(THATS_ME);
          setHidden(null);
        },
      },
    });
  };

  const when = !request.readyAt
    ? "With a code from one more person, they can sign in an hour later."
    : Date.parse(request.readyAt) <= openedAt
      ? "They can sign in now."
      : `They can sign in at ${soonTime(request.readyAt)}.`;

  return (
    <section
      aria-labelledby="help-card-title"
      className="mb-6 rounded-[var(--radius-lg)] border border-warning-line bg-warning-soft p-4"
    >
      <div className="flex gap-3">
        <ShieldAlert className="mt-0.5 size-5 shrink-0 text-warning" strokeWidth={1.75} />
        <div className="min-w-0 flex-1">
          <h2 id="help-card-title" className="text-body-lg font-semibold text-text">
            Someone is getting into your account
          </h2>
          <p className="mt-1 text-body leading-relaxed text-text">
            {who} {request.helpers.length > 1 ? "are" : "is"} helping them. {when} If it isn&rsquo;t you, stop it.
          </p>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2 sm:ml-8 sm:max-w-[320px]">
        <Button variant="primary" size="md" fullWidth loading={stop.isPending} onClick={() => stop.mutate()}>
          Stop it
        </Button>
        <Button variant="secondary" size="md" fullWidth disabled={stop.isPending} onClick={thatsMe}>
          That&rsquo;s me
        </Button>
      </div>
    </section>
  );
}
