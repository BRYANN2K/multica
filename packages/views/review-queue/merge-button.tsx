"use client";

import { Button } from "@multica/ui/components/ui/button";
import { HoldButton } from "@multica/ui/components/ui/hold-button";
import { useT } from "../i18n";
import type { TrainMerge } from "./use-train-merge";

/** "Merge", held when the person asked for that. Off until the train takes it. */
export function MergeButton({ merge, label }: { merge: TrainMerge; label?: string }) {
  const { t } = useT("review");
  if (!merge.offered) return null;
  if (!merge.ready) {
    return (
      <Button size="sm" disabled>
        {label ?? t(($) => $.merge.merge)}
      </Button>
    );
  }
  return (
    <HoldButton size="sm" hold={merge.hold} disabled={merge.busy} onConfirm={merge.merge}>
      {merge.hold ? t(($) => $.merge.hold) : (label ?? t(($) => $.merge.merge))}
    </HoldButton>
  );
}
