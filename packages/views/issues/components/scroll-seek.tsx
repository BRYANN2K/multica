"use client";

// What a list shows of a task while it is flung: what reads it, and nothing that
// can be pressed. Mounting whole rows and cards is what drops frames at that speed.

import type { Issue } from "@multica/core/types";
import type { ScrollSeekConfiguration, ScrollSeekPlaceholderProps } from "react-virtuoso";

/** Pixels per tenth of a second, as the list measures them. */
const FLING = 150;
const SLOW = 60;

export const SCROLL_SEEK: ScrollSeekConfiguration = {
  enter: (velocity) => Math.abs(velocity) > FLING,
  exit: (velocity) => Math.abs(velocity) < SLOW,
};

type SeekProps = ScrollSeekPlaceholderProps & { context?: readonly Issue[] };

export function ListSeekRow({ index, height, context }: SeekProps) {
  const issue = context?.[index];
  return (
    <div data-slot="issue-list-seek" style={{ height }} className="flex min-w-0 items-center gap-3 overflow-hidden px-10 text-body">
      <span className="w-16 shrink-0 text-caption tabular-nums text-muted-foreground">{issue?.identifier}</span>
      <span className="truncate">{issue?.title}</span>
    </div>
  );
}

export function BoardSeekCard({ index, height, context }: SeekProps) {
  const issue = context?.[index];
  return (
    <div data-slot="board-card-seek" style={{ height }} className={index === 0 ? "overflow-hidden" : "overflow-hidden pt-[var(--board-card-gap,var(--space-xs,0.5rem))]"}>
      <div className="h-full overflow-hidden rounded-board-card border-[0.5px] border-board-card-border bg-board-card p-3">
        <p className="text-caption tabular-nums text-muted-foreground">{issue?.identifier}</p>
        <p className="mt-1 line-clamp-2 text-body font-medium leading-snug">{issue?.title}</p>
      </div>
    </div>
  );
}
