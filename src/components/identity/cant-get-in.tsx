"use client";

import * as React from "react";
import { cn } from "../ui/primitives";
import { useToast } from "../ui/toast";

type ReportSheet = typeof import("../report-sheet").ReportSheet;

/**
 * "I can't get in", on every screen that asks someone to sign in: the welcome
 * screen, the key and code screens, and the invite page. It opens the
 * "Something wrong?" form in its "Can't get in?" form, which works signed out
 * and reaches whoever runs Divvy, so no phone number or name of theirs has to
 * appear in the app (SIGN-IN-PLAN phase 6.1).
 *
 * The form is fetched on the first tap. Imported up front, it changed how the
 * app's code is split, and Home and the invite page downloaded more for a
 * link few people ever tap.
 */
export function CantGetIn({ className }: { className?: string }) {
  const toast = useToast();
  const [Sheet, setSheet] = React.useState<ReportSheet | null>(null);
  const [open, setOpen] = React.useState(false);

  const show = () => {
    if (Sheet) {
      setOpen(true);
      return;
    }
    import("../report-sheet").then(
      (module) => {
        setSheet(() => module.ReportSheet);
        setOpen(true);
      },
      () => toast({ tone: "offline", title: "You’re offline", description: "Try again when you’re back online." }),
    );
  };

  return (
    <>
      <button
        type="button"
        onClick={show}
        className={cn(
          "tap-44 relative py-1 text-body font-medium text-muted underline-offset-2 hover:underline",
          className,
        )}
      >
        I can&rsquo;t get in
      </button>
      {Sheet ? <Sheet open={open} onClose={() => setOpen(false)} cantGetIn /> : null}
    </>
  );
}
