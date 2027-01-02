"use client";

/** A road drawn as its branches in order, with what is known of each. */

import { Fragment, type ReactNode } from "react";
import type { StopState } from "@multica/core/delivery/roads";
import { ArrowRight, Check, GitBranch, TriangleAlert, Undo2 } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";

export interface RoadChip {
  branch: string;
  /** Drawn dashed: a version may pass it over. */
  optional?: boolean;
  state?: StopState;
  /** What is known of the branch, after its name. */
  said?: ReactNode;
}

const TONE: Partial<Record<StopState, string>> = {
  arrived: "border-success/50 text-foreground",
  next: "border-brand text-foreground",
  jumped: "border-warning/50 text-warning",
  reverted: "border-warning/50 text-warning",
};

const MARK: Partial<Record<StopState, typeof Check>> = { arrived: Check, reverted: Undo2, jumped: TriangleAlert };

export function RoadLine({ chips, label, className }: { chips: readonly RoadChip[]; label: string; className?: string }) {
  return (
    <ol aria-label={label} className={cn("flex min-w-0 flex-wrap items-center gap-1.5", className)}>
      {chips.map((chip, i) => {
        const Mark = i === 0 ? GitBranch : chip.state && MARK[chip.state];
        return (
          <Fragment key={chip.branch}>
            {i > 0 && (
              <li aria-hidden className="flex text-faint-foreground">
                <ArrowRight className="size-3.5" />
              </li>
            )}
            <li
              data-state={chip.state}
              aria-current={chip.state === "next" ? "step" : undefined}
              className={cn(
                "flex min-h-7 min-w-0 items-center gap-1.5 rounded-md border bg-card px-2.5 py-1 text-caption text-muted-foreground",
                chip.optional && "border-dashed",
                chip.state && TONE[chip.state],
              )}
            >
              {Mark && <Mark aria-hidden className={cn("size-3.5 shrink-0", chip.state === "arrived" && "text-success")} />}
              <bdi className="truncate font-mono font-semibold text-foreground">{chip.branch}</bdi>
              {chip.said && <span className="min-w-0">{chip.said}</span>}
            </li>
          </Fragment>
        );
      })}
    </ol>
  );
}

/** The roads of one repository, drawn from what the project reads of it. */
export const roadChips = (
  road: { branches: { branch: string; optional?: boolean }[] },
  said: (branch: string, index: number) => ReactNode,
): RoadChip[] => road.branches.map((b, i) => ({ branch: b.branch, optional: b.optional, said: said(b.branch, i) }));
