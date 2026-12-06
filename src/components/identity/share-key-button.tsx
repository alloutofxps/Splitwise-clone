"use client";

import * as React from "react";
import { Check, Share } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import type { ButtonVariant } from "@/components/ui/button-style";
import { useClientValue } from "@/components/ui/state-hooks";
import { canShareRecoveryKey, shareRecoveryKey } from "@/lib/client/recovery";

/**
 * "Save to Notes or Files": the recovery key into the phone's own share menu,
 * in one tap (RULES G3). On the setup key screen and in You's Recovery key
 * sheet, above "Copy key" and "Save as file", which stay.
 *
 * Not shown where the browser has no share menu (Firefox on a computer, Chrome
 * on Linux): there the other two are the ways to save it, as before.
 */
export function ShareKeyButton({
  recoveryKey,
  variant,
  iconClassName,
  className,
}: {
  recoveryKey: string;
  variant: ButtonVariant;
  iconClassName: string;
  className?: string;
}) {
  const canShare = useClientValue(canShareRecoveryKey, false);
  const [saved, setSaved] = React.useState(false);
  const timer = React.useRef<number | undefined>(undefined);
  React.useEffect(() => () => window.clearTimeout(timer.current), []);

  if (!canShare) return null;

  return (
    <Button
      variant={saved ? "positive" : variant}
      size="md"
      fullWidth
      className={className}
      onClick={() => {
        void shareRecoveryKey(recoveryKey).then((result) => {
          // A file saved instead (the menu failed) shows in the browser's own
          // downloads; only a finished share earns "Saved".
          if (result !== "shared") return;
          setSaved(true);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setSaved(false), 2500);
        });
      }}
      icon={saved ? <Check className={iconClassName} /> : <Share className={iconClassName} strokeWidth={1.75} />}
    >
      {saved ? "Saved" : "Save to Notes or Files"}
    </Button>
  );
}
