"use client";

import * as React from "react";
import { Paperclip, Pencil, Send, Trash2, X } from "lucide-react";
import { Sheet, ConfirmSheet } from "../ui/sheet";
import { useResetOnClose } from "../ui/state-hooks";
import { useResetOnOpen } from "../ui/use-reset-on-open";
import { Amount } from "../ui/money";
import { Avatar } from "../ui/avatar";
import { Button, Skeleton, cn, haptic } from "../ui/primitives";
import { useToast } from "../ui/toast";
import { CategoryGlyph } from "./category-glyph";
import { ExpenseComposer } from "./composer-after-load";
import {
  useAddComment,
  useComments,
  useDeleteAttachment,
  useDeleteExpense,
  useRestoreExpense,
  useExpense,
} from "@/lib/client/queries";
import { reasonFor } from "@/lib/client/api";
import { categoryById } from "@/lib/categories";
import { formatMoney } from "@/lib/money";
import { standingWords } from "@/lib/split-summary";
import { shortDate } from "@/lib/day-groups";
import type { PersonDto } from "@/lib/types";

/**
 * One expense, in full.
 *
 * The split breakdown is the point: anyone in the group can open any expense
 * and see exactly how the number they owe was arrived at. Making that
 * inspectable is what stops a shared ledger turning into an argument.
 */
export function ExpenseDetailSheet({
  expenseId,
  onClose,
  meId,
  people,
  startInEdit,
}: {
  expenseId: string | null;
  onClose: () => void;
  meId: string;
  people: Map<string, PersonDto>;
  /** Open straight into editing, from a row's Edit action. */
  startInEdit?: boolean;
}) {
  const toast = useToast();
  const { data: expense, isLoading } = useExpense(expenseId ?? undefined);
  const { data: comments } = useComments(expenseId ?? undefined);
  const addComment = useAddComment(expenseId ?? "");
  const deleteExpense = useDeleteExpense();
  const restoreExpense = useRestoreExpense();
  const deleteAttachment = useDeleteAttachment(expenseId ?? "");

  const [editing, setEditing] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [confirmRemoveReceipt, setConfirmRemoveReceipt] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState("");

  // Cleared when the sheet closes, not when it opens: the detail sheet renders
  // from a query rather than from a draft, so there is nothing stale to flash,
  // and doing it on close keeps a half-written comment from reappearing.
  useResetOnClose(Boolean(expenseId), () => {
    setEditing(false);
    setConfirmDelete(false);
    setConfirmRemoveReceipt(null);
    setDraft("");
  });
  useResetOnOpen(Boolean(expenseId), () => setEditing(Boolean(startInEdit)));

  const remove = async () => {
    if (!expense) return;
    // Captured before the mutation: the sheet closes and its query goes with
    // it, so by the time anyone taps Undo there is nothing left to read this
    // from.
    const { id, groupId, description } = expense;
    try {
      await deleteExpense.mutateAsync({ id, groupId });
      haptic([10, 40, 10]);
      toast({
        tone: "success",
        title: `${description} deleted`,
        // The row is tombstoned rather than destroyed and every balance is
        // derived, so putting it back costs one field. Offering that is the
        // difference between a delete people can risk and one they cannot.
        action: {
          label: "Undo",
          onClick: () => {
            restoreExpense.mutate(
              { id, groupId },
              {
                onSuccess: () => toast({ tone: "success", title: `${description} restored` }),
                onError: (error) => toast({ tone: "error", title: "Couldn't bring that back", description: reasonFor(error) }),
              },
            );
          },
        },
      });
      setConfirmDelete(false);
      onClose();
    } catch (error) {
      toast({ tone: "error", title: "Couldn't delete that", description: reasonFor(error) });
    }
  };

  const removeReceipt = async () => {
    if (!expense || !confirmRemoveReceipt) return;
    try {
      await deleteAttachment.mutateAsync({
        id: confirmRemoveReceipt,
        groupId: expense.groupId,
      });
      haptic([10, 40, 10]);
      toast({ tone: "success", title: "Receipt removed" });
    } catch (error) {
      toast({ tone: "error", title: "Couldn't remove that receipt", description: reasonFor(error) });
    } finally {
      setConfirmRemoveReceipt(null);
    }
  };

  const category = expense ? categoryById(expense.categoryId) : null;

  return (
    <>
      <Sheet
        open={Boolean(expenseId) && !editing}
        onClose={onClose}
        tall
        ariaLabel={expense ? `Expense: ${expense.description}` : "Expense"}
      >
        {isLoading || !expense ? (
          <div className="space-y-3 px-5 py-4">
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-4 w-24" />
            <Skeleton className="mt-4 h-24 w-full rounded-[var(--radius-lg)]" />
          </div>
        ) : (
          <div className="px-5 pb-6">
            {/* Head: what, how much, who added it and when; and what you can do. */}
            <div className="flex items-start gap-3.5 pt-1">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-surface-2 text-text">
                <CategoryGlyph name={category!.icon} className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <h2 dir="auto" className="text-left text-title-lg font-semibold leading-tight tracking-[-0.02em] text-text">
                  {expense.description}
                </h2>
                <p className="mt-1 text-caption text-subtle">
                  Added by{" "}
                  {expense.createdByPersonId === meId
                    ? "you"
                    : <bdi>{people.get(expense.createdByPersonId)?.displayName.split(" ")[0] ?? "someone"}</bdi>}{" "}
                  · {shortDate(new Date(expense.date), new Date(expense.date).getFullYear() !== new Date().getFullYear())}
                  {" "}· {category!.name}
                </p>
              </div>
            </div>

            <div className="mt-3 flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => setEditing(true)} icon={<Pencil className="size-4" strokeWidth={1.75} />}>
                Edit
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setConfirmDelete(true)}
                icon={<Trash2 className="size-4" strokeWidth={1.75} />}
                className="text-danger"
              >
                Delete
              </Button>
            </div>

            <div className="mt-5 flex flex-wrap items-baseline gap-x-2">
              <Amount
                value={expense.amount}
                currency={expense.currency}
                tone="plain"
                className="text-display font-semibold tracking-[-0.03em]"
              />
              {expense.currency !== expense.settlementCurrency ? (
                <span className="tabular text-body text-subtle">
                  ≈ {formatMoney(BigInt(expense.convertedAmount), expense.settlementCurrency)}
                </span>
              ) : null}
            </div>

            {/* Who paid and who owes, each person once ------------------- */}
            <div className="mt-5">
              <SectionLabel>{`Who paid and who owes · ${splitLabel(expense.splitMode).toLowerCase()}`}</SectionLabel>
              <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-lg)] border border-line">
                {[...new Set([...expense.payers.map((payer) => payer.personId), ...expense.splits.filter((split) => split.included || BigInt(split.amount) !== 0n).map((split) => split.personId)])].map((personId) => {
                  const person = people.get(personId);
                  if (!person) return null;
                  const paid = expense.payers
                    .filter((payer) => payer.personId === personId)
                    .reduce((total, payer) => total + BigInt(payer.amount), 0n);
                  const split = expense.splits.find((entry) => entry.personId === personId);
                  const share = split ? BigInt(split.amount) : 0n;
                  const net = paid - share;
                  const theirItems = expense.items.filter((item) => item.participantIds.includes(personId));
                  const isMe = personId === meId;

                  const parts: string[] = [];
                  if (paid > 0n) parts.push(`paid ${formatMoney(paid, expense.currency)}`);
                  if (share > 0n) parts.push(`share ${formatMoney(share, expense.currency)}`);
                  if (split?.percent !== null && split?.percent !== undefined) parts.push(`${split.percent}%`);
                  else if (split?.weight !== null && split?.weight !== undefined) parts.push(`${split.weight} ${split.weight === 1 ? "share" : "shares"}`);

                  return (
                    <li key={personId} className="flex items-start gap-3 px-4 py-3">
                      <Avatar person={person} size="sm" className="mt-0.5" />
                      <span className="min-w-0 flex-1">
                        <span dir="auto" className="block truncate text-left text-body-lg font-medium text-text">
                          {isMe ? "You" : person.displayName}
                        </span>
                        <span className="tabular block text-caption text-subtle">{parts.join(" · ")}</span>
                        {theirItems.length > 0 ? (
                          <span className="mt-0.5 block text-caption text-subtle">
                            {theirItems.map((item) => item.name).join(", ")}
                          </span>
                        ) : null}
                      </span>
                      <span className="shrink-0 pt-0.5 text-right">
                        {net === 0n ? (
                          <span className="text-caption text-subtle">even</span>
                        ) : (
                          <span
                            className={cn(
                              "tabular block text-body font-medium",
                              net > 0n ? "text-positive-text" : "text-negative-text",
                            )}
                          >
                            {/* The adding screen's words: "gets back", "owes". */}
                            {standingWords(net, isMe, expense.currency)}
                          </span>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>

            {/* Attachments ------------------------------------------------ */}
            {expense.attachments.length > 0 ? (
              <div className="mt-5">
                <SectionLabel>Receipts</SectionLabel>
                <ul className="grid grid-cols-3 gap-2">
                  {expense.attachments.map((attachment) => (
                    <li key={attachment.id} className="relative">
                      <a
                        href={attachment.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block aspect-square overflow-hidden rounded-[var(--radius-md)] border border-line bg-surface-2 transition active:opacity-70"
                      >
                        {attachment.mimeType.startsWith("image/") ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={attachment.url}
                            alt={attachment.filename}
                            loading="lazy"
                            className="size-full object-cover"
                          />
                        ) : (
                          <span className="flex size-full items-center justify-center text-subtle">
                            <Paperclip className="size-6" />
                          </span>
                        )}
                      </a>
                      {/*
                        Sits outside the link rather than inside it, so tapping
                        the receipt opens it and only the corner removes it. A
                        44px target would cover a third of a thumbnail, so this
                        one is smaller by design and the confirm step below is
                        what actually protects against a fat finger.
                      */}
                      <button
                        type="button"
                        aria-label={`Remove ${attachment.filename}`}
                        disabled={deleteAttachment.isPending}
                        onClick={() => {
                          haptic();
                          setConfirmRemoveReceipt(attachment.id);
                        }}
                        className="absolute -right-1.5 -top-1.5 flex size-6 items-center justify-center rounded-full border border-[var(--card-border)] bg-surface text-muted transition active:opacity-70 disabled:opacity-40"
                      >
                        <X className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {/* Notes ------------------------------------------------------ */}
            {expense.notes ? (
              <div className="mt-5">
                <SectionLabel>Note</SectionLabel>
                <p className="whitespace-pre-wrap rounded-[var(--radius-md)] bg-surface-2 px-3.5 py-3 text-body-lg leading-relaxed text-text">
                  {expense.notes}
                </p>
              </div>
            ) : null}

            {/* Comments --------------------------------------------------- */}
            <div className="mt-5">
              <SectionLabel>
                {comments && comments.length > 0
                  ? `${comments.length} comment${comments.length === 1 ? "" : "s"}`
                  : "Comments"}
              </SectionLabel>

              {comments && comments.length > 0 ? (
                <ul className="mb-3 space-y-2.5">
                  {comments.map((comment) => {
                    const person = people.get(comment.personId);
                    return (
                      <li key={comment.id} className="flex gap-2.5">
                        {person ? <Avatar person={person} size="xs" /> : null}
                        <span className="min-w-0 flex-1">
                          <span dir="auto" className="block text-left text-caption font-semibold text-muted">
                            {comment.personId === meId
                              ? "You"
                              : (person?.displayName ?? "Someone")}
                          </span>
                          <span dir="auto" className="mt-0.5 block whitespace-pre-wrap text-left text-body-lg leading-snug text-text">
                            {comment.body}
                          </span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : null}

              <div className="flex gap-2">
                <input
                  value={draft}
                  onChange={(event) => setDraft(event.target.value.slice(0, 2000))}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && draft.trim()) {
                      addComment.mutate(draft.trim());
                      setDraft("");
                    }
                  }}
                  dir="auto"
                  placeholder="Add a comment"
                  className="h-11 min-w-0 flex-1 rounded-[var(--radius-md)] border border-field-edge bg-surface-2 px-3.5 text-input text-text outline-none transition placeholder:text-subtle focus:ring-[1.5px] focus:ring-text"
                />
                <button
                  onClick={() => {
                    if (!draft.trim()) return;
                    haptic();
                    addComment.mutate(draft.trim());
                    setDraft("");
                  }}
                  disabled={!draft.trim()}
                  aria-label="Post comment"
                  className="flex size-11 shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-brand text-inverse transition-opacity active:opacity-70 disabled:opacity-40"
                >
                  <Send className="size-[18px]" />
                </button>
              </div>
            </div>

          </div>
        )}
      </Sheet>

      {/*
        Always there, and open only once the expense has loaded. Edit from a
        row's menu asks for editing before the expense arrives; mounted only
        then, the composer started out already open, never filled its form
        in from the expense (that happens as it opens), and showed an empty
        "Add an expense" panel.
      */}
      <ExpenseComposer
        open={editing && Boolean(expense)}
        expense={expense}
        onClose={() => setEditing(false)}
      />

      <ConfirmSheet
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => void remove()}
        loading={deleteExpense.isPending}
        title="Delete this expense?"
        description="Everyone's balances will update as if it never happened."
        confirmLabel="Delete"
      />

      <ConfirmSheet
        open={Boolean(confirmRemoveReceipt)}
        onClose={() => setConfirmRemoveReceipt(null)}
        onConfirm={() => void removeReceipt()}
        loading={deleteAttachment.isPending}
        title="Remove this receipt?"
        description="The photo will be deleted. The expense and balances won't change."
        confirmLabel="Remove"
      />
    </>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-2 px-1 text-caption font-medium text-subtle">
      {children}
    </p>
  );
}

function splitLabel(mode: string): string {
  switch (mode) {
    case "EQUAL":
      return "Split equally";
    case "EXACT":
      return "Split by exact amounts";
    case "PERCENT":
      return "Split by percentage";
    case "SHARES":
      return "Split by shares";
    case "ADJUSTMENT":
      return "Split evenly plus extras";
    case "ITEMIZED":
      return "Split by item";
    default:
      return "Split";
  }
}
