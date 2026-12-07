"use client";

import * as React from "react";
import { Sheet } from "@/components/ui/sheet";
import { Button } from "@/components/ui/primitives";
import { whatsNewDate, type WhatsNewAction, type WhatsNewItem } from "@/lib/whats-new";

/**
 * "What's new": what changed in Divvy, newest first
 * (`lib/whats-new.ts`, SIGN-IN-PLAN.md section 6).
 *
 * Opened from You with everything since they joined, or by itself on Home
 * with just what's unread, when some of it is important
 * (`components/news-on-open.tsx`). Someone new sees an empty list, not a
 * backlog. An item's one button shows only where it still means something:
 * "Back up now" to someone whose account isn't backed up yet.
 */
export function WhatsNewSheet({
  open,
  onClose,
  items,
  note,
  canDo,
  onAction,
}: {
  open: boolean;
  onClose: () => void;
  items: readonly WhatsNewItem[];
  /** A line under the list, such as where to find it again. */
  note?: string;
  /** Whether an item's button applies to them now. */
  canDo: (action: WhatsNewAction) => boolean;
  onAction: (action: WhatsNewAction) => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title="What’s new">
      <div className="px-5 pb-6">
        {items.length === 0 ? (
          <p className="text-body leading-relaxed text-muted">
            Nothing new yet. When Divvy changes, you’ll see it here.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {items.map((item) => (
              <li key={item.id} className="py-4 first:pt-0 last:pb-0">
                <p className="text-caption text-subtle">{whatsNewDate(item)}</p>
                <h3 className="mt-1 text-body-lg font-semibold text-text">{item.title}</h3>
                <p className="mt-1 text-body leading-relaxed text-muted">{item.body}</p>
                {item.action && canDo(item.action.kind) ? (
                  <Button
                    variant="secondary"
                    size="md"
                    className="mt-3"
                    onClick={() => onAction(item.action!.kind)}
                  >
                    {item.action.label}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {note ? <p className="mt-5 text-caption text-subtle">{note}</p> : null}
      </div>
    </Sheet>
  );
}
