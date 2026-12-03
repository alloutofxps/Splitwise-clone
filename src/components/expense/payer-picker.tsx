"use client";

import * as React from "react";
import { Check, Users } from "lucide-react";
import { ConfirmSheet, Sheet } from "../ui/sheet";
import { useResetOnOpen } from "../ui/use-reset-on-open";
import { Avatar } from "../ui/avatar";
import { Button, cn, haptic } from "../ui/primitives";
import { formatMoney } from "@/lib/money";
import { CompactAmountInput } from "../ui/money";
import { apportion } from "@/lib/split";
import { closeAction, sameMoney } from "@/lib/panel-close";
import type { PersonDto } from "@/lib/types";

/**
 * Who fronted the money.
 *
 * One payer is the overwhelmingly common case, so that is a single-tap list.
 * Multiple payers - two people split the hotel deposit on separate cards -
 * exists behind a toggle rather than in the main flow, because putting an
 * amount field next to every name would slow down the case that happens ninety
 * percent of the time.
 */
export function PayerPicker({
  open,
  onClose,
  members,
  meId,
  currency,
  total,
  payers,
  onChange,
}: {
  open: boolean;
  onClose: () => void;
  members: PersonDto[];
  meId: string;
  currency: string;
  total: bigint;
  payers: { personId: string; amount: bigint }[];
  onChange: (payers: { personId: string; amount: bigint }[]) => void;
}) {
  const [multiple, setMultiple] = React.useState(payers.length > 1);
  const [local, setLocal] = React.useState(payers);

  useResetOnOpen(open, () => {
    setLocal(payers);
    setMultiple(payers.length > 1);
  });

  const assigned = local.reduce((sum, payer) => sum + payer.amount, 0n);
  const remaining = total - assigned;

  const pickSingle = (personId: string) => {
    haptic();
    // A single payer always covers the whole amount, so there is nothing to
    // type - the choice and the amount are the same action.
    onChange([{ personId, amount: total }]);
    onClose();
  };

  const toggleMultiple = (personId: string) => {
    haptic();
    setLocal((current) => {
      const exists = current.some((payer) => payer.personId === personId);
      const next = exists
        ? current.filter((payer) => payer.personId !== personId)
        : [...current, { personId, amount: 0n }];

      // Re-spread the total across whoever is now selected, so switching
      // someone on gives a sensible starting number instead of a zero.
      if (next.length === 0) return next;
      const shares = apportion(total, next.map(() => 1));
      return next.map((payer, index) => ({ ...payer, amount: shares[index] }));
    });
  };

  // Closing by ×, Escape, a tap outside or a swipe down. These used to throw
  // the changes away without a word; now what adds up is kept, and what
  // doesn't is asked about. (Picking one payer already saves and closes.)
  const [askToDiscard, setAskToDiscard] = React.useState(false);
  const valid = local.length > 0 && remaining === 0n;
  const requestClose = (): false | void => {
    const edited = !sameMoney(local, payers);
    const action = closeAction({ edited, valid, differs: edited });
    if (action === "keep") onChange(local);
    if (action !== "ask") return onClose();
    setAskToDiscard(true);
    return false;
  };
  const gap =
    local.length === 0
      ? "Nobody is picked as paying."
      : remaining > 0n
        ? `${formatMoney(remaining, currency)} still to add.`
        : `${formatMoney(-remaining, currency)} over the total.`;

  return (
    <>
    <Sheet
      open={open}
      onClose={requestClose}
      title="Who paid?"
      footer={
        multiple ? (
          <div>
            <p
              className={cn(
                "mb-2.5 text-center text-body font-semibold",
                remaining === 0n ? "text-muted" : "text-danger",
              )}
            >
              {remaining === 0n
                ? "Adds up to the total"
                : remaining > 0n
                  ? `${formatMoney(remaining, currency)} still to add`
                  : `${formatMoney(-remaining, currency)} over the total`}
            </p>
            <Button
              variant="primary"
              size="lg"
              fullWidth
              disabled={remaining !== 0n || local.length === 0}
              onClick={() => {
                onChange(local);
                onClose();
              }}
            >
              Done
            </Button>
          </div>
        ) : undefined
      }
    >
      <div className="px-5 pb-6">
        {/* The names come first: one person paying is the usual case, and a
            mock test found the switch above them read as the question. */}
        <ul className="space-y-1.5">
          {members.map((member) => {
            const payer = local.find((entry) => entry.personId === member.id);
            const selected = Boolean(payer);

            return (
              <li key={member.id}>
                <div
                  className={cn(
                    "flex items-center gap-3 rounded-[var(--radius-md)] border px-3 py-2.5 transition",
                    selected ? "border-brand/40 bg-brand-soft/40" : "border-line bg-surface",
                  )}
                >
                  <button
                    aria-pressed={selected}
                    onClick={() =>
                      multiple ? toggleMultiple(member.id) : pickSingle(member.id)
                    }
                    // The whole height of the row, not just the avatar's 32.
                    className="-my-2.5 flex min-w-0 flex-1 items-center gap-3 py-2.5 text-left"
                  >
                    {multiple ? (
                      // With more than one payer, every name is a tick box:
                      // an empty circle until picked, so it's plain that the
                      // others can be added too.
                      <span
                        aria-hidden
                        className={cn(
                          "flex size-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors",
                          selected ? "border-brand bg-brand" : "border-line-strong",
                        )}
                      >
                        {selected ? <Check className="size-3 text-inverse" strokeWidth={3} /> : null}
                      </span>
                    ) : null}
                    <Avatar person={member} size="sm" />
                    <span dir="auto" className="min-w-0 flex-1 truncate text-left text-body-lg font-semibold text-text">
                      {member.id === meId ? "You" : member.displayName}
                    </span>
                    {!multiple && selected ? (
                      <Check className="size-[18px] shrink-0 text-brand" strokeWidth={3} />
                    ) : null}
                  </button>

                  {multiple && selected ? (
                    <CompactAmountInput
                      value={payer!.amount}
                      currency={currency}
                      onChange={(amount) =>
                        setLocal((current) =>
                          current.map((entry) =>
                            entry.personId === member.id ? { ...entry, amount } : entry,
                          ),
                        )
                      }
                      label={`Paid by ${member.id === meId ? "you" : member.displayName}`}
                    />
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>

        <button
          aria-pressed={multiple}
          onClick={() => {
            haptic();
            const next = !multiple;
            setMultiple(next);
            if (!next && local.length > 0) {
              setLocal([{ personId: local[0].personId, amount: total }]);
            }
          }}
          className={cn(
            "mt-4 flex w-full items-center gap-2.5 rounded-[var(--radius-md)] border px-3.5 py-2.5 text-left transition active:opacity-70",
            multiple ? "border-brand/40 bg-brand-soft" : "border-line bg-surface",
          )}
        >
          <Users className={cn("size-4", multiple ? "text-brand" : "text-subtle")} />
          <span className="flex-1 text-body-lg font-semibold text-text">
            More than one person paid
          </span>
          <span
            className={cn(
              "flex size-5 items-center justify-center rounded-full border-2 transition",
              multiple ? "border-brand bg-brand" : "border-line-strong",
            )}
          >
            {multiple ? <Check className="size-3 text-inverse" strokeWidth={3} /> : null}
          </span>
        </button>
      </div>
    </Sheet>

    <ConfirmSheet
      open={askToDiscard}
      onClose={() => setAskToDiscard(false)}
      onConfirm={() => {
        setAskToDiscard(false);
        onClose();
      }}
      title="This doesn't add up yet"
      description={`${gap} If you close it now, your changes to who paid won't be kept.`}
      cancelLabel="Keep editing"
      confirmLabel="Discard changes"
    />
    </>
  );
}

