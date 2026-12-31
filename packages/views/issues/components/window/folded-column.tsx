"use client";

import { useDroppable } from "@dnd-kit/core";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../../i18n";
import { FOLDED_WIDTH } from "./step-line-layout";

/**
 * A step with no card: its name upright. A press opens it. A card dragged over
 * it is taken while folded, so no column moves under the pointer.
 */
export function FoldedColumn({
  id,
  label,
  count,
  onUnfold,
}: {
  id: string;
  label: string;
  count: number;
  onUnfold: (id: string) => void;
}) {
  const { t } = useT("tasks");
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <button
      ref={setNodeRef}
      type="button"
      data-slot="folded-column"
      aria-label={t(($) => $.board.unfold, { step: label })}
      onClick={() => onUnfold(id)}
      style={{ width: FOLDED_WIDTH }}
      className={cn(
        "flex shrink-0 cursor-pointer flex-col items-center gap-3 rounded-board-column py-2 text-caption text-muted-foreground transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring motion-reduce:transition-none",
        isOver && "bg-accent/60 text-foreground outline-2 outline-solid outline-brand",
      )}
    >
      <span className="tabular-nums">{count > 0 ? count : " "}</span>
      <span className="min-h-0 truncate [writing-mode:vertical-rl] rotate-180">{label}</span>
    </button>
  );
}
