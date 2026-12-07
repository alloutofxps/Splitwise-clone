"use client";

import * as React from "react";
import { FileText } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import { findRecoveryKey } from "@/lib/recovery-key";

/**
 * Where a recovery key is given back to Divvy: pasted, or picked as the file
 * Divvy saved (`divvy-recovery-key.txt`, `saveRecoveryKeyFile`).
 *
 * Picking the file matters more than it looks. The key is 47 characters of
 * noise that nobody types, and a file in Files or Drive is far easier to find
 * again than to copy from. The key is pulled out of the file here, in the
 * browser, so the box shows what will be sent and nothing else in the file
 * leaves the phone.
 *
 * Used wherever the key is asked for (RULES G4): signing in from setup and
 * from an invite, checking it in You, and confirming it's you before deleting
 * the account. Combine two accounts has a one-line box that also takes a
 * sign-in code, so it uses `KeyFileButton` on its own.
 */
export function KeyInput({
  value,
  onChange,
  onSubmit,
  label,
  hideLabel = false,
  autoFocus = false,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  label: string;
  /** For a screen whose heading already says what the box is for. */
  hideLabel?: boolean;
  autoFocus?: boolean;
}) {
  const [fileProblem, setFileProblem] = React.useState<string | null>(null);
  const id = React.useId();

  return (
    <div>
      <label
        htmlFor={id}
        className={hideLabel ? "sr-only" : "mb-1.5 block text-body font-semibold text-muted"}
      >
        {label}
      </label>
      <textarea
        id={id}
        value={value}
        onChange={(event) => {
          setFileProblem(null);
          onChange(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && onSubmit) {
            event.preventDefault();
            onSubmit();
          }
        }}
        rows={3}
        placeholder="dvy_…"
        autoFocus={autoFocus}
        autoCapitalize="none"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="go"
        className="w-full resize-none rounded-[var(--radius-md)] border border-field-edge bg-surface-2 p-3.5 font-mono text-input text-text outline-none transition placeholder:text-subtle focus:ring-[1.5px] focus:ring-text"
      />
      <KeyFileButton onKey={onChange} problem={fileProblem} onProblem={setFileProblem} />
    </div>
  );
}

/**
 * "Choose the file you saved": opens the phone's file picker, finds the key in the
 * file that's picked, and hands back just the key. Says so, under the button,
 * when the file isn't one.
 *
 * The problem is held by whoever shows the box, so typing in the box can clear
 * it; `KeyInput` does. Left alone, it keeps its own.
 */
export function KeyFileButton({
  onKey,
  label = "Choose the file you saved",
  problem,
  onProblem,
}: {
  onKey: (key: string) => void;
  label?: string;
  problem?: string | null;
  onProblem?: (problem: string | null) => void;
}) {
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [ownProblem, setOwnProblem] = React.useState<string | null>(null);
  const shown = onProblem ? problem : ownProblem;
  const say = onProblem ?? setOwnProblem;

  const pick = async (file: File) => {
    // A key file is under 300 bytes. Anything far bigger isn't one, and
    // reading it whole would be a waste on a phone.
    if (file.size > 64 * 1024) {
      say("That file is too big to be a recovery key. Choose the file Divvy saved.");
      return;
    }
    const key = findRecoveryKey(await file.text());
    if (!key) {
      say("There’s no Divvy recovery key in that file.");
      return;
    }
    say(null);
    onKey(key);
  };

  return (
    <>
      <Button
        variant="secondary"
        size="md"
        fullWidth
        className="mt-2"
        icon={<FileText className="size-[17px]" strokeWidth={1.75} />}
        onClick={() => fileRef.current?.click()}
      >
        {label}
      </Button>
      {/* The real picker, opened by the button above. Its value is cleared after
          each pick, so choosing the same file again still does something. */}
      <input
        ref={fileRef}
        type="file"
        accept=".txt,text/plain"
        tabIndex={-1}
        aria-hidden
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void pick(file);
        }}
      />
      <p role="alert" className="mt-2 text-body leading-relaxed text-danger empty:hidden">
        {shown}
      </p>
    </>
  );
}
