"use client";

import type { ReactNode } from "react";
import { Button } from "@multica/ui/components/ui/button";
import { HoldButton } from "@multica/ui/components/ui/hold-button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@multica/ui/components/ui/tooltip";
import { useT } from "../i18n";
import type { TrainMerge } from "./use-train-merge";

/** "Merge into dev", once the train has said where. */
export function useMergeLabel(merge: TrainMerge): string | undefined {
  const { t } = useT("window");
  return merge.target ? t(($) => $.task.merge_into, { branch: merge.target }) : undefined;
}

interface Props {
  merge: TrainMerge;
  /** What it does, in its own words; that it is held is then said by its title. */
  label?: string;
  icon?: ReactNode;
  /** No room beside it: the note is read on the button. */
  compact?: boolean;
}

/** "Merge", held when the person asked for that. Off until the train takes it. */
export function MergeButton({ merge, label, icon, compact = false }: Props) {
  const { t } = useT("review");
  if (!merge.offered) return null;
  const hint = merge.ready && merge.hold && label ? t(($) => $.merge.hold_hint) : undefined;
  const button = !merge.ready ? (
    <Button size="sm" disabled>
      {icon}
      {label ?? t(($) => $.merge.merge)}
    </Button>
  ) : (
    <HoldButton size="sm" hold={merge.hold} disabled={merge.busy} onConfirm={merge.merge} title={compact ? undefined : hint}>
      {icon}
      {label ?? (merge.hold ? t(($) => $.merge.hold) : t(($) => $.merge.merge))}
    </HoldButton>
  );
  if (!compact || !(merge.note || hint)) return button;
  return (
    <Tooltip>
      {/* Around the button: one that is off answers no pointer, and its reason is what is looked for. */}
      <TooltipTrigger render={<span className="inline-flex shrink-0" />}>{button}</TooltipTrigger>
      <TooltipContent className="max-w-72">
        {merge.note}
        {hint && <span className="block">{hint}</span>}
      </TooltipContent>
    </Tooltip>
  );
}
