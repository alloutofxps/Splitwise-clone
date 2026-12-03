"use client";

import * as React from "react";
import { Check, Equal, Hash, Percent, Plus, Receipt, SlidersHorizontal, Trash2 } from "lucide-react";
import { ConfirmSheet, Sheet } from "../ui/sheet";
import { useResetOnOpen } from "../ui/use-reset-on-open";
import { Avatar } from "../ui/avatar";
import { Button, cn, haptic } from "../ui/primitives";
import { formatMoney } from "@/lib/money";
import { CompactAmountInput } from "../ui/money";
import { resolveSplit, type SplitMode, type SplitParticipant } from "@/lib/split";
import { closeAction, sameMoney } from "@/lib/panel-close";
import { fillLastAmount, fillLastPercent, startingPercents } from "@/lib/fill-rest";
import type { PersonDto } from "@/lib/types";

/**
 * The split editor.
 *
 * Six ways to divide a bill, all of which people genuinely use:
 *
 *   equally      four of us had dinner
 *   exact        I know precisely what each person's share is
 *   percent      we split the rent 60/40
 *   shares       the couple counts as two, I count as one
 *   extras       we split evenly, but Sam also had the £6 cocktail
 *   itemised     here is the receipt, tick what you ordered
 *
 * The running total at the bottom is the thing that makes any of this usable:
 * it says how much is still unassigned, in the currency, at all times. Nobody
 * should have to do mental arithmetic to satisfy a form.
 */

const MODES: { value: SplitMode; label: string; icon: React.ReactNode; blurb: string }[] = [
  { value: "EQUAL", label: "Equally", icon: <Equal className="size-4" />, blurb: "Split the total evenly between everyone selected." },
  { value: "EXACT", label: "Exactly", icon: <Hash className="size-4" />, blurb: "Type in each person's amount. It has to add up to the total." },
  { value: "PERCENT", label: "Percent", icon: <Percent className="size-4" />, blurb: "Split by percent. It has to add up to 100%." },
  { value: "SHARES", label: "Shares", icon: <SlidersHorizontal className="size-4" />, blurb: "Give some people a bigger share. For example, 2 for a couple and 1 for everyone else." },
  { value: "ADJUSTMENT", label: "Extras", icon: <Plus className="size-4" />, blurb: "Split evenly, then add anything extra that one person had." },
  { value: "ITEMIZED", label: "By item", icon: <Receipt className="size-4" />, blurb: "Type in each item on the bill and tick who had it." },
];

export interface SplitEditorProps {
  open: boolean;
  onClose: () => void;
  members: PersonDto[];
  meId: string;
  currency: string;
  total: bigint;
  mode: SplitMode;
  participants: SplitParticipant[];
  /** The receipt lines of an itemised split, so reopening the editor keeps them. */
  items: ReceiptItem[];
  payerIds: string[];
  onChange: (mode: SplitMode, participants: SplitParticipant[], items: ReceiptItem[]) => void;
}

export function SplitEditor({
  open,
  onClose,
  members,
  meId,
  currency,
  total,
  mode,
  participants,
  items: initialItems,
  payerIds,
  onChange,
}: SplitEditorProps) {
  const [localMode, setLocalMode] = React.useState<SplitMode>(mode);
  const [local, setLocal] = React.useState<SplitParticipant[]>(participants);
  const [items, setItems] = React.useState<ReceiptItem[]>([]);
  // Whether the person has typed, ticked or tapped anything since opening.
  // Switching tabs alone doesn't count (see `requestClose`).
  const [edited, setEdited] = React.useState(false);
  // What was typed by hand on the Exactly and Percent tabs, person by person,
  // so going to another tab and back doesn't lose it. Shares and extras keep
  // theirs anyway: switching tabs never overwrites them.
  const [typed, setTyped] = React.useState<{
    EXACT?: Record<string, bigint>;
    PERCENT?: Record<string, number>;
  }>({});

  useResetOnOpen(open, () => {
    setEdited(false);
    setTyped({});
    setLocalMode(mode);
    // The lines come from the draft, not from whatever this editor last held:
    // editing an itemised expense opens with its receipt, and a fresh expense
    // opens empty.
    setItems(initialItems);
    // Anyone who joined the group since this draft was started still needs a
    // row, or they silently drop out of the split.
    setLocal(
      members.map(
        (member) =>
          participants.find((p) => p.personId === member.id) ?? {
            personId: member.id,
            included: true,
          },
      ),
    );
  });

  const resolved = resolveSplit({
    mode: localMode,
    total,
    participants: local,
    payerIds,
    items: items.map((item) => ({
      id: item.id,
      amount: item.amount ?? 0n,
      participantIds: item.participantIds,
    })),
  });

  // The person's own changes go through these, so closing knows to keep them.
  const editLocal = (action: React.SetStateAction<SplitParticipant[]>) => {
    setEdited(true);
    setLocal(action);
  };
  const editItems = (action: React.SetStateAction<ReceiptItem[]>) => {
    setEdited(true);
    setItems(action);
  };

  /**
   * Once everyone in but one has a number typed by hand, that one gets
   * what's left (see `@/lib/fill-rest`). Only on Exactly and Percent.
   */
  const fillLast = (
    mode: SplitMode,
    entries: SplitParticipant[],
    typedHere: ReadonlySet<string>,
  ): SplitParticipant[] =>
    mode === "EXACT"
      ? fillLastAmount(entries, typedHere, total)
      : mode === "PERCENT"
        ? fillLastPercent(entries, typedHere)
        : entries;

  const update = (personId: string, changes: Partial<SplitParticipant>) => {
    // Amounts and percents are worked out afresh on every switch to their
    // tab, so remember the ones typed by hand (see `switchMode`).
    const typedHere = new Set(
      Object.keys((localMode === "EXACT" ? typed.EXACT : localMode === "PERCENT" ? typed.PERCENT : undefined) ?? {}),
    );
    if (localMode === "EXACT" && changes.amount !== undefined) {
      const amount = changes.amount;
      typedHere.add(personId);
      setTyped((current) => ({ ...current, EXACT: { ...current.EXACT, [personId]: amount } }));
    }
    if (localMode === "PERCENT" && changes.percent !== undefined) {
      const percent = changes.percent;
      typedHere.add(personId);
      setTyped((current) => ({ ...current, PERCENT: { ...current.PERCENT, [personId]: percent } }));
    }
    editLocal((current) =>
      fillLast(
        localMode,
        current.map((entry) =>
          entry.personId === personId ? { ...entry, ...changes } : entry,
        ),
        typedHere,
      ),
    );
  };

  /**
   * Switching modes seeds the new one from the current split rather than
   * resetting it, so moving from "equally" to "exactly" to nudge one number
   * does not wipe the other three.
   *
   * Anything typed by hand on the tab being returned to wins over the seed,
   * so typing €50 on Exactly, looking at Shares and coming back still shows
   * €50. Who's in carries across tabs: it's the same question on each.
   */
  const switchMode = (next: SplitMode) => {
    haptic();
    const current = resolveSplit({ mode: localMode, total, participants: local, payerIds });
    const byId = new Map(current.splits.map((s) => [s.personId, s]));

    setLocal((entries) => {
      // Percents that make exactly 100%, from each person's share of the money.
      const seeds = startingPercents(
        entries.map((entry) => byId.get(entry.personId)?.amount ?? 0n),
        total,
        entries.map((entry) => byId.get(entry.personId)?.included ?? true),
      );
      const typedHere = new Set<string>();
      const seeded = entries.map((entry, index) => {
        const split = byId.get(entry.personId);
        const share = split?.amount ?? 0n;
        const included = split?.included ?? true;

        const typedAmount = included ? typed.EXACT?.[entry.personId] : undefined;
        const typedPercent = included ? typed.PERCENT?.[entry.personId] : undefined;
        if ((next === "EXACT" && typedAmount !== undefined) || (next === "PERCENT" && typedPercent !== undefined)) {
          typedHere.add(entry.personId);
        }

        switch (next) {
          case "EXACT":
            return { ...entry, included, amount: typedAmount ?? share };
          case "PERCENT":
            return { ...entry, included, percent: typedPercent ?? seeds[index] };
          case "SHARES":
            return { ...entry, included, weight: included ? (entry.weight ?? 1) : 0 };
          case "ADJUSTMENT":
            return { ...entry, included, adjustment: entry.adjustment ?? 0n };
          default:
            return { ...entry, included };
        }
      });
      // Coming back to a tab where all but one were typed: that one still
      // gets what's left.
      return fillLast(next, seeded, typedHere);
    });
    setLocalMode(next);
  };

  const commit = () => {
    // Itemised splits resolve to plain amounts before saving, so the stored
    // expense is a normal one and every balance path stays identical. The
    // lines go back too: they used to be dropped here, and the composer then
    // re-resolved "by item" with no items - an even split - so the per-item
    // amounts the person had just entered were thrown away on save.
    if (localMode === "ITEMIZED") {
      onChange(
        "ITEMIZED",
        resolved.splits.map((split) => ({
          personId: split.personId,
          included: split.included,
          amount: split.amount,
        })),
        items,
      );
    } else {
      onChange(localMode, local, []);
    }
    onClose();
  };

  // Closing by ×, Escape, a tap outside or a swipe down. These used to throw
  // the changes away without a word, so the expense was saved with the old
  // split. Now what adds up is kept, and what doesn't is asked about.
  const [askToDiscard, setAskToDiscard] = React.useState(false);
  const requestClose = (): false | void => {
    // How the money divided when the panel opened, from the draft itself.
    const before = resolveSplit({
      mode,
      total,
      participants,
      payerIds,
      items: initialItems.map((item) => ({
        id: item.id,
        amount: item.amount ?? 0n,
        participantIds: item.participantIds,
      })),
    });
    const valid = resolved.errors.length === 0;
    const action = closeAction({
      edited,
      valid,
      differs: valid && (before.errors.length > 0 || !sameMoney(before.splits, resolved.splits)),
    });
    if (action === "keep") return commit();
    if (action === "close") return onClose();
    setAskToDiscard(true);
    return false;
  };

  const activeMode = MODES.find((m) => m.value === localMode)!;

  return (
    <>
    <Sheet
      open={open}
      onClose={requestClose}
      tall
      title="How does it split?"
      footer={
        <div>
          <RunningTotal
            mode={localMode}
            resolved={resolved}
            total={total}
            currency={currency}
            local={local}
          />
          <Button
            variant="primary"
            size="lg"
            fullWidth
            className="mt-3"
            disabled={resolved.errors.length > 0}
            onClick={commit}
          >
            Done
          </Button>
        </div>
      }
    >
      <div className="px-5 pb-6">
        {/* Mode picker ---------------------------------------------------- */}
        {/* The six ways to split, all in view: two rows of three, each with
            its icon. They were a row of words that ran off the edge, and on
            a phone "By item" could only be found by scrolling sideways. */}
        <div className="grid grid-cols-3 gap-2">
          {MODES.map((option) => {
            const active = option.value === localMode;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => switchMode(option.value)}
                aria-pressed={active}
                className={cn(
                  "flex min-h-[3.5rem] flex-col items-center justify-center gap-1 rounded-[var(--radius-md)] border px-1.5 py-2 text-center text-caption font-semibold leading-tight transition-colors",
                  active
                    ? "border-text bg-text text-inverse"
                    : "border-line bg-surface text-text hover:bg-surface-2",
                )}
              >
                <span aria-hidden className={active ? "text-inverse" : "text-muted"}>
                  {option.icon}
                </span>
                {option.label}
              </button>
            );
          })}
        </div>

        <p className="mt-3 text-body leading-relaxed text-muted">{activeMode.blurb}</p>

        {/* Itemised gets its own editor ----------------------------------- */}
        {localMode === "ITEMIZED" ? (
          <ItemEditor
            items={items}
            setItems={editItems}
            members={members}
            meId={meId}
            currency={currency}
            total={total}
          />
        ) : (
          <>
            {localMode === "EQUAL" ? (
              <div className="mt-4 flex gap-2">
                <MiniButton onClick={() => editLocal((c) => c.map((e) => ({ ...e, included: true })))}>
                  Everyone
                </MiniButton>
                <MiniButton
                  onClick={() =>
                    editLocal((c) => c.map((e) => ({ ...e, included: e.personId === meId })))
                  }
                >
                  Just me
                </MiniButton>
              </div>
            ) : null}

            <ul className="ring-inside mt-4 divide-y divide-line overflow-hidden rounded-[var(--radius-lg)] border border-line">
              {members.map((member) => {
                const entry = local.find((e) => e.personId === member.id);
                if (!entry) return null;
                const split = resolved.splits.find((s) => s.personId === member.id);

                return (
                  <ParticipantRow
                    key={member.id}
                    member={member}
                    isMe={member.id === meId}
                    entry={entry}
                    mode={localMode}
                    currency={currency}
                    resolvedAmount={split?.amount ?? 0n}
                    onUpdate={(changes) => update(member.id, changes)}
                  />
                );
              })}
            </ul>
          </>
        )}
      </div>
    </Sheet>

    <ConfirmSheet
      open={askToDiscard}
      onClose={() => setAskToDiscard(false)}
      onConfirm={() => {
        setAskToDiscard(false);
        onClose();
      }}
      title="This split doesn't add up yet"
      description={`${resolved.errors[0] ? friendlyError(resolved.errors[0], currency) : ""} If you close it now, your changes to the split won't be kept.`.trim()}
      cancelLabel="Keep editing"
      confirmLabel="Discard changes"
    />
    </>
  );
}

// ---------------------------------------------------------------------------

function ParticipantRow({
  member,
  isMe,
  entry,
  mode,
  currency,
  resolvedAmount,
  onUpdate,
}: {
  member: PersonDto;
  isMe: boolean;
  entry: SplitParticipant;
  mode: SplitMode;
  currency: string;
  resolvedAmount: bigint;
  onUpdate: (changes: Partial<SplitParticipant>) => void;
}) {
  const included = entry.included !== false;

  return (
    <li
      className={cn("flex items-center gap-3 px-4 py-2.5 transition-colors", !included && "bg-surface-2/60")}
    >
      <button
        onClick={() => {
          haptic();
          onUpdate({ included: !included });
        }}
        className="flex min-w-0 flex-1 items-center gap-3 text-left"
        aria-pressed={included}
      >
        {/* A visible tick, so who's in is never a guess. */}
        <span
          aria-hidden
          className={cn(
            "flex size-5 shrink-0 items-center justify-center rounded-full border-[1.5px] transition-colors",
            included ? "border-text bg-text text-inverse" : "border-line-strong",
          )}
        >
          {included ? <Check className="size-3" strokeWidth={3} /> : null}
        </span>
        <Avatar person={member} size="sm" className={cn(!included && "opacity-50")} />
        <span className="min-w-0 flex-1">
          <span dir="auto" className={cn("block truncate text-left text-body-lg font-medium", included ? "text-text" : "text-subtle")}>
            {isMe ? "You" : member.displayName}
          </span>
          {included && mode !== "EXACT" ? (
            <span className="tabular block text-caption text-subtle">
              {formatMoney(resolvedAmount, currency)}
            </span>
          ) : null}
        </span>
      </button>

      {included ? (
        <ModeInput
          mode={mode}
          entry={entry}
          currency={currency}
          onUpdate={onUpdate}
          personName={isMe ? "you" : member.displayName}
        />
      ) : null}
    </li>
  );
}

/** A percent as the box shows it: at most two decimals, a third as "33.33". */
function percentText(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/**
 * The box for one person's percent.
 *
 * It keeps the text as typed. It used to show the number itself, so typing
 * "12." turned straight back into "12" and the point was lost: "12.5" typed
 * key by key came out as 125%. What's typed is kept to digits, one point and
 * two decimals; a change from outside (the last person filled in) replaces
 * it.
 */
function PercentField({
  value,
  onChange,
  label,
}: {
  value: number;
  onChange: (value: number) => void;
  label: string;
}) {
  const [text, setText] = React.useState(() => percentText(value));
  const [seen, setSeen] = React.useState(value);
  if (seen !== value) {
    setSeen(value);
    if (Number(text || 0) !== value) setText(percentText(value));
  }

  return (
    <div className="flex shrink-0 items-baseline gap-1">
      <input
        inputMode="decimal"
        autoComplete="off"
        value={text}
        onChange={(event) => {
          const [whole, ...rest] = event.target.value.replace(/[^\d.]/g, "").split(".");
          const masked = rest.length > 0 ? `${whole}.${rest.join("").slice(0, 2)}` : whole;
          setText(masked);
          const parsed = Number(masked === "." ? 0 : masked || 0);
          onChange(Number.isFinite(parsed) ? parsed : 0);
        }}
        onFocus={(event) => event.currentTarget.select()}
        // Without a name a screen reader only says "edit text".
        aria-label={label}
        className="tabular w-16 rounded-[var(--radius-xs)] bg-surface-2 px-2 py-1.5 text-right text-input font-semibold text-text outline-none focus:ring-[1.5px] focus:ring-text"
      />
      <span className="text-body font-semibold text-subtle">%</span>
    </div>
  );
}

function ModeInput({
  mode,
  entry,
  currency,
  onUpdate,
  personName,
}: {
  mode: SplitMode;
  entry: SplitParticipant;
  currency: string;
  onUpdate: (changes: Partial<SplitParticipant>) => void;
  personName: string;
}) {
  switch (mode) {
    case "EXACT":
      return (
        <CompactAmountInput
          value={entry.amount ?? 0n}
          currency={currency}
          onChange={(amount) => onUpdate({ amount })}
          label={`Share for ${personName}`}
        />
      );

    case "PERCENT":
      return (
        <PercentField
          value={entry.percent ?? 0}
          onChange={(percent) => onUpdate({ percent })}
          label={`Percent for ${personName}`}
        />
      );

    case "SHARES":
      return (
        <Stepper
          value={entry.weight ?? 1}
          onChange={(weight) => onUpdate({ weight })}
          personName={personName}
        />
      );

    case "ADJUSTMENT":
      return (
        <div className="flex shrink-0 items-center gap-1">
          <span className="text-body font-semibold text-subtle">+</span>
          <CompactAmountInput
            value={entry.adjustment ?? 0n}
            currency={currency}
            onChange={(adjustment) => onUpdate({ adjustment })}
            label={`Extra for ${personName}`}
          />
        </div>
      );

    default:
      return null;
  }
}


/** Shares for one person. Its buttons say whose share they change: every
 * one used to be "One more share", so a screen reader list of them was a
 * row of the same words. */
function Stepper({
  value,
  onChange,
  personName,
}: {
  value: number;
  onChange: (value: number) => void;
  personName: string;
}) {
  return (
    <div className="flex shrink-0 items-center gap-1 rounded-full bg-surface-2 p-1">
      <button
        onClick={() => {
          haptic();
          onChange(Math.max(0, value - 1));
        }}
        aria-label={`One fewer share for ${personName}`}
        className="flex size-7 items-center justify-center rounded-full text-input font-semibold text-muted transition active:opacity-70 hover:bg-surface-3"
      >
        −
      </button>
      <span className="tabular w-6 text-center text-body-lg font-semibold text-text">{value}</span>
      <button
        onClick={() => {
          haptic();
          onChange(Math.min(99, value + 1));
        }}
        aria-label={`One more share for ${personName}`}
        className="flex size-7 items-center justify-center rounded-full text-input font-semibold text-muted transition active:opacity-70 hover:bg-surface-3"
      >
        +
      </button>
    </div>
  );
}

function MiniButton({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      onClick={() => {
        haptic();
        onClick();
      }}
      className="tap-44 relative rounded-full border border-[var(--card-border)] bg-surface px-3 py-1.5 text-caption font-semibold text-muted transition active:opacity-70 hover:bg-surface-2"
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------

/**
 * The line that says whether the split is finished.
 *
 * Phrased as what is *left*, not what is assigned, because "12.50 to go" tells
 * you what to do next and "87.50 of 100 assigned" makes you subtract.
 */
function RunningTotal({
  mode,
  resolved,
  total,
  currency,
  local,
}: {
  mode: SplitMode;
  resolved: ReturnType<typeof resolveSplit>;
  total: bigint;
  currency: string;
  local: SplitParticipant[];
}) {
  if (resolved.errors.length > 0) {
    return (
      <p className="rounded-[var(--radius-sm)] bg-danger-soft px-3 py-2 text-center text-body font-semibold text-danger">
        {friendlyError(resolved.errors[0], currency)}
      </p>
    );
  }

  const assigned = resolved.splits.reduce((sum, split) => sum + split.amount, 0n);
  const included = resolved.splits.filter((s) => s.included).length;

  if (mode === "PERCENT") {
    const percent = local.reduce((sum, entry) => sum + (entry.percent ?? 0), 0);
    return (
      <p className="text-center text-body font-semibold text-muted">
        {Math.round(percent * 10) / 10}% split between {included}{" "}
        {included === 1 ? "person" : "people"}
      </p>
    );
  }

  return (
    <p className="text-center text-body font-semibold text-muted">
      <span className="tabular text-text">
        {formatMoney(assigned, currency)}
      </span>{" "}
      of{" "}
      <span className="tabular text-text">
        {formatMoney(total, currency)}
      </span>{" "}
      · {included} {included === 1 ? "person" : "people"}
    </p>
  );
}

/**
 * The split engine reports gaps in raw minor units, since it has no formatter.
 * Rewrite those into the user's currency before showing them.
 */
function friendlyError(message: string, currency: string): string {
  return message.replace(/\b(\d+)\b/g, (match) => {
    const value = BigInt(match);
    // Percentages and people counts are small; amounts are in minor units.
    if (message.includes("%")) return match;
    return formatMoney(value, currency);
  });
}

// ---------------------------------------------------------------------------
// Itemised
// ---------------------------------------------------------------------------

export interface ReceiptItem {
  id: string;
  name: string;
  amount: bigint | null;
  participantIds: string[];
}

/**
 * Receipt-level splitting.
 *
 * Whatever the items do not cover - tax, tip, service - is shared in proportion
 * to what each person ordered, which is how a tip actually works: the person
 * who had the lobster pays more of it than the person who had tap water.
 */
function ItemEditor({
  items,
  setItems,
  members,
  meId,
  currency,
  total,
}: {
  items: ReceiptItem[];
  setItems: React.Dispatch<React.SetStateAction<ReceiptItem[]>>;
  members: PersonDto[];
  meId: string;
  currency: string;
  total: bigint;
}) {
  const itemised = items.reduce((sum, item) => sum + (item.amount ?? 0n), 0n);
  const extras = total - itemised;

  const addItem = () => {
    haptic();
    setItems((current) => [
      ...current,
      {
        id: `item_${Date.now()}_${current.length}`,
        name: "",
        amount: null,
        // Default to everyone: the common line is one the table shared.
        participantIds: members.map((m) => m.id),
      },
    ]);
  };

  return (
    <div className="mt-4">
      <ul className="space-y-2.5">
        {items.map((item, index) => (
          <li key={item.id} className="rounded-[var(--radius-md)] border border-[var(--card-border)] bg-surface p-3">
            <div className="flex items-center gap-2">
              <input
                value={item.name}
                onChange={(event) =>
                  setItems((current) =>
                    current.map((entry) =>
                      entry.id === item.id ? { ...entry, name: event.target.value } : entry,
                    ),
                  )
                }
                placeholder={`Item ${index + 1}`}
                className="min-w-0 flex-1 border-b border-field-edge bg-transparent text-input font-semibold text-text outline-none placeholder:text-subtle"
              />
              <CompactAmountInput
                value={item.amount ?? 0n}
                currency={currency}
                onChange={(amount) =>
                  setItems((current) =>
                    current.map((entry) =>
                      entry.id === item.id ? { ...entry, amount } : entry,
                    ),
                  )
                }
                label={item.name.trim() ? `Price of ${item.name.trim()}` : `Price of item ${index + 1}`}
                className="w-[72px]"
              />
              <button
                onClick={() => {
                  haptic();
                  setItems((current) => current.filter((entry) => entry.id !== item.id));
                }}
                aria-label="Remove item"
                className="flex size-8 shrink-0 items-center justify-center rounded-full text-subtle transition active:opacity-70 hover:bg-danger-soft hover:text-danger"
              >
                <Trash2 className="size-4" />
              </button>
            </div>

            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {members.map((member) => {
                const active = item.participantIds.includes(member.id);
                return (
                  <button
                    key={member.id}
                    onClick={() => {
                      haptic();
                      setItems((current) =>
                        current.map((entry) =>
                          entry.id === item.id
                            ? {
                                ...entry,
                                participantIds: active
                                  ? entry.participantIds.filter((id) => id !== member.id)
                                  : [...entry.participantIds, member.id],
                              }
                            : entry,
                        ),
                      );
                    }}
                    className={cn(
                      "flex items-center gap-1.5 rounded-full border py-1 pl-1 pr-2.5 text-caption font-semibold transition active:opacity-70",
                      active
                        ? "border-brand/40 bg-brand-soft text-brand-soft-text"
                        : "border-line bg-surface-2 text-subtle",
                    )}
                  >
                    <Avatar person={member} size="xs" className={active ? "" : "opacity-50"} />
                    <bdi>{member.id === meId ? "You" : member.displayName.split(" ")[0]}</bdi>
                  </button>
                );
              })}
            </div>
          </li>
        ))}
      </ul>

      <button
        onClick={addItem}
        className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-[var(--radius-md)] border border-dashed border-line-strong py-3 text-body-lg font-semibold text-muted transition active:opacity-70 hover:bg-surface-2"
      >
        <Plus className="size-4" />
        Add an item
      </button>

      {items.length > 0 ? (
        <p className="mt-3 rounded-[var(--radius-sm)] bg-surface-2 px-3 py-2 text-center text-caption font-semibold text-muted">
          {extras > 0n ? (
            <>
              <span className="tabular text-text">
                {formatMoney(extras, currency)}
              </span>{" "}
              of tax and tip, split by how much each person ordered
            </>
          ) : extras < 0n ? (
            <span className="text-danger">
              Items come to more than the total by {formatMoney(-extras, currency)}
            </span>
          ) : (
            "Items add up to the whole bill"
          )}
        </p>
      ) : null}
    </div>
  );
}
