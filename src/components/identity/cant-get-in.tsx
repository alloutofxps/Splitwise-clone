"use client";

import * as React from "react";
import { cn } from "../ui/primitives";
import { ReportSheet } from "../report-sheet";

/**
 * "I can't get in", on every screen that asks someone to sign in: the welcome
 * screen, the key and code screens, and the invite page. It opens the
 * "Something wrong?" form in its "Can't get in?" form, which works signed out
 * and reaches whoever runs Divvy, so no phone number or name of theirs has to
 * appear in the app (SIGN-IN-PLAN phase 6.1).
 */
export function CantGetIn({ className }: { className?: string }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          "tap-44 relative py-1 text-body font-medium text-muted underline-offset-2 hover:underline",
          className,
        )}
      >
        I can&rsquo;t get in
      </button>
      <ReportSheet open={open} onClose={() => setOpen(false)} cantGetIn />
    </>
  );
}
