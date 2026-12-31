"use client";

import { Button } from "@multica/ui/components/ui/button";
import { HoldButton } from "@multica/ui/components/ui/hold-button";
import { useT } from "../i18n";
import type { TrainMerge } from "./use-train-merge";

/** "Merge", held when the person asked for that. Off until the train takes it. */
export function MergeButton({ merge }: { merge: TrainMerge }) {
  const { t } = useT("review");
  if (!merge.offered) return null;
  if (!merge.ready) {
    return (
      <Button size="sm" disabled>
        {t(($) => $.merge.merge)}
      </Button>
    );
  }
  return (
    <HoldButton size="sm" hold={merge.hold} disabled={merge.busy} onConfirm={merge.merge}>
      {t(($) => (merge.hold ? $.merge.hold : $.merge.merge))}
    </HoldButton>
  );
}
