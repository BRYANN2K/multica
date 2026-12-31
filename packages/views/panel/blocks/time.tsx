"use client";

import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { issueTasksOptions, issueTimelineOptions } from "@multica/core/issues/queries";
import { History } from "@multica/ui/icons";
import type { Issue } from "@multica/core/types";
import { useDurationFormat } from "../../common/duration";
import { useStatusLabel } from "../../issues/utils/status-label";
import { workflowHistory, type Visit } from "../../issues/utils/workflow-history";
import { useT } from "../../i18n";
import { useBlockIssue, usePanelContext } from "../panel-context";
import { BlockFrame, type BlockProps } from "./frame";

/** The time each step held the card, all visits together, in the order it first got there. */
export function timeByStep(visits: readonly Pick<Visit, "status" | "duration">[]): { status: string; ms: number }[] {
  const total = new Map<string, number>();
  for (const { status, duration } of visits) {
    if (status && duration != null) total.set(status, (total.get(status) ?? 0) + duration);
  }
  return [...total].map(([status, ms]) => ({ status, ms })).filter((step) => step.ms > 0);
}

/** The rows of the time spent in each step, or nothing when none is recorded yet. */
export function useStepTimes(wsId: string, issue: Issue | null): ReactNode {
  const { formatDuration } = useDurationFormat();
  const { t } = useT("panel");
  const statusLabel = useStatusLabel(wsId);
  const { data: timeline } = useQuery({ ...issueTimelineOptions(issue?.id ?? ""), enabled: !!issue });
  const { data: tasks } = useQuery({ ...issueTasksOptions(issue?.id ?? ""), enabled: !!issue });
  if (!issue || !timeline) return null;
  // The step it is at counts up to the last read.
  const steps = timeByStep(workflowHistory({ issue, timeline, tasks }, Date.now()).visits);
  if (steps.length === 0) return null;
  const longest = Math.max(...steps.map((step) => step.ms));
  return steps.map(({ status, ms }) => (
    <div key={status} className="grid h-6 grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-center gap-2 text-caption">
      <span className="truncate">{statusLabel(status)}</span>
      <span aria-hidden className="h-2">
        <span className="block h-full w-full origin-left rounded-r-xs bg-brand" style={{ transform: `scaleX(${Math.max(0.015, ms / longest)})` }} />
      </span>
      <span className="text-muted-foreground tabular-nums">{ms < 60_000 ? t(($) => $.time.under_minute) : formatDuration(ms)}</span>
    </div>
  ));
}

export function TimeBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  const { wsId } = usePanelContext();
  const rows = useStepTimes(wsId, useBlockIssue(block));
  if (!rows) return null;
  return (
    <BlockFrame block={block} title={t(($) => $.block.time)} icon={History}>
      {rows}
    </BlockFrame>
  );
}
