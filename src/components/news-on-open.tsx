"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { useMarkWhatsNewRead } from "@/lib/client/queries";
import { backupNeeded } from "@/lib/client/recovery";
import { importantUnread, unreadItems, type WhatsNewItem } from "@/lib/whats-new";
import type { MeDto, WayBack } from "@/lib/types";

type WhatsNewSheet = typeof import("@/components/whats-new-sheet").WhatsNewSheet;

/** How long Home has to settle (its outline giving way, its figures in) before the sheet rises. */
const SETTLE_MS = 700;

/**
 * Something important in "What's new", shown once by itself, the next time
 * Divvy opens on Home (SIGN-IN-PLAN.md section 6). Only a few times a year.
 *
 * Shown with whatever else is unread, and marked read on the server the
 * moment it opens, so it isn't shown again here or on any other phone, and
 * the dot in You goes too.
 *
 * Not on the visit where someone has just set up or signed in, which has
 * screens of its own, nor when Divvy opened to add an expense: those wait
 * for the next time. Not over another panel either. Its screen is fetched
 * only when there's something to show, so nobody else downloads it.
 */
export function NewsOnOpen({
  me,
  wayBack,
  fresh,
  skip,
}: {
  me: MeDto;
  wayBack: WayBack | undefined;
  /**
   * The server has answered since Divvy opened. Until then the account may be
   * the copy kept on this phone, which can still say unread after it was read
   * on another phone.
   */
  fresh: boolean;
  /** This visit already has something to do: setup, signing in, or adding an expense. */
  skip: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { mutate: markRead } = useMarkWhatsNewRead();
  // Decided once per visit, from the account as it was when Home first showed.
  const [decided, setDecided] = React.useState(false);
  const opened = React.useRef(false);
  const [due, setDue] = React.useState<WhatsNewItem[] | null>(null);
  const [Sheet, setSheet] = React.useState<WhatsNewSheet | null>(null);
  const [open, setOpen] = React.useState(false);

  const createdAt = me.createdAt;
  // Missing from a dashboard kept by an older version, which says nothing.
  const seenAt: string | null | undefined = me.whatsNewSeenAt;
  if (!decided && (skip || (fresh && pathname === "/" && seenAt !== undefined))) {
    setDecided(true);
    if (!skip && seenAt !== undefined && importantUnread(createdAt, seenAt)) setDue(unreadItems(createdAt, seenAt));
  }

  React.useEffect(() => {
    if (!due || opened.current || pathname !== "/") return;
    let live = true;
    const timer = window.setTimeout(() => {
      // Never on top of a panel someone has just opened; the next visit to Home will do.
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      import("@/components/whats-new-sheet").then(
        (m) => {
          if (!live || opened.current) return;
          opened.current = true;
          setSheet(() => m.WhatsNewSheet);
          setOpen(true);
          markRead();
        },
        () => {},
      );
    }, SETTLE_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [due, pathname, markRead]);

  if (!Sheet || !due) return null;
  return (
    <Sheet
      open={open}
      onClose={() => setOpen(false)}
      items={due}
      note="You can find this again under You, What’s new."
      canDo={(action) => action === "back-up" && backupNeeded(wayBack)}
      onAction={() => {
        setOpen(false);
        // The same place as Home's "Back up your account".
        router.push("/account?back-up");
      }}
    />
  );
}
