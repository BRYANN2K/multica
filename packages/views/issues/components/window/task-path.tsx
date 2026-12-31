"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useWorkspaceId } from "@multica/core/hooks";
import { workflowStep } from "@multica/core/issue-workflows";
import type { AgentTask, Issue, IssueStatus, TimelineEntry } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { Button } from "@multica/ui/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { ChevronDown } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { formatDuration } from "../../../dashboard/utils";
import { useLocale, useT } from "../../../i18n";
import { useStepHandlerLabel } from "../../../workflows/step-handler";
import { useStatusLabel } from "../../utils/status-label";
import { workflowHistory, type Visit } from "../../utils/workflow-history";
import { laneOf, useTaskWorkflow } from "../task-flow";
import { formatRunning, runningTask } from "./facts";
import { taskPath, type PathStep } from "./task-path-data";

/** How often the times move while nothing runs. */
const IDLE_TICK_MS = 30_000;
/** A step never gets narrower than this: past it, the path scrolls. */
const STEP_MIN_WIDTH = 72;
/** One line of return arcs: its words and its rule. */
const LANE_HEIGHT = 20;
const ARC_HEIGHT = 12;

function useTick(every: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(id);
  }, [every]);
  return now;
}

/** The card's way through its workflow: the time in each step, and the returns. */
export function TaskPath({
  issue,
  timeline,
  tasks,
  onMove,
}: {
  issue: Issue;
  timeline: readonly TimelineEntry[];
  tasks: readonly AgentTask[] | undefined;
  /** Absent for who may not move it. */
  onMove?: (status: IssueStatus) => void;
}) {
  const { t } = useT("tasks");
  const workflow = useTaskWorkflow(issue);
  const running = !!runningTask(tasks);
  const now = useTick(running ? 1000 : IDLE_TICK_MS);
  const history = useMemo(() => workflowHistory({ issue, timeline, tasks }, now), [issue, timeline, tasks, now]);
  const scroller = useRef<HTMLDivElement>(null);
  const shown = !!workflow;
  // A path wider than the page opens on the step the task is in, not on the first.
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const center = () => {
      const here = box.querySelector('[aria-current="step"]');
      if (!here) return;
      const at = here.getBoundingClientRect();
      const view = box.getBoundingClientRect();
      box.scrollLeft += at.left + at.width / 2 - (view.left + view.width / 2);
    };
    center();
    if (typeof ResizeObserver === "undefined") return;
    const resized = new ResizeObserver(center);
    resized.observe(box);
    return () => resized.disconnect();
  }, [shown, issue.id, issue.status]);
  if (!workflow) return null;
  // A lane skips steps; one the task has been through stays.
  const lane = laneOf(workflow, issue)?.key;
  const onPath = workflow.steps.filter(
    (s) => !lane || !s.lane_keys?.length || s.lane_keys.includes(lane) || s.status_key === issue.status || history.visits.some((v) => v.status === s.status_key),
  );
  const { steps, returns } = taskPath(
    onPath.map((s) => s.status_key),
    issue.status,
    history.visits,
  );
  const count = steps.length;
  const at = (index: number) => `${((index + 0.5) / count) * 100}%`;
  const lanes = returns.reduce((most, back) => Math.max(most, back.lane + 1), 0);
  const reached = steps.reduce((last, step, i) => (step.visited || step.current ? i : last), 0);
  // The top padding is the room the live halo grows into: a scroller clips it.
  return (
    <div ref={scroller} data-slot="task-path" data-find-ignore className="overflow-x-auto pt-4">
      <div style={{ minWidth: count * STEP_MIN_WIDTH }}>
        <div className="relative" style={{ height: lanes * LANE_HEIGHT + (lanes > 0 ? ARC_HEIGHT : 0) }}>
          {returns.map((back) => (
            <div
              key={`${back.from}-${back.to}`}
              className="absolute bottom-0 rounded-t-lg border-x border-t border-destructive"
              style={{
                left: at(back.to),
                width: `${((back.from - back.to) / count) * 100}%`,
                height: ARC_HEIGHT + back.lane * LANE_HEIGHT,
              }}
            >
              <span className="absolute bottom-full left-1/2 -translate-x-1/2 whitespace-nowrap bg-background px-1 text-caption text-destructive">
                {t(($) => $.task.sent_back, { count: back.count })}
              </span>
              <ChevronDown aria-hidden className="absolute -bottom-1 left-0 size-3 -translate-x-1/2 text-destructive" />
            </div>
          ))}
        </div>
        <ol aria-label={t(($) => $.board.steps_label)} className="relative flex">
          <span aria-hidden className="absolute top-2 h-0.5 bg-border" style={{ left: at(0), right: `${(0.5 / count) * 100}%` }} />
          <span aria-hidden className="absolute top-2 h-0.5 bg-info" style={{ left: at(0), width: `${(reached / count) * 100}%` }} />
          {steps.map((step) => (
            <li key={step.status} className="relative min-w-0 flex-1">
              <Step
                step={step}
                running={running}
                visits={history.visits}
                elapsed={step.current && running ? runElapsed(history.visits, now) : null}
                handler={workflowStep(workflow, step.status)}
                onMove={onMove}
              />
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

/** How long the card has been in its current step. */
function runElapsed(visits: readonly Visit[], now: number): number | null {
  const start = visits.at(-1)?.start;
  return start == null ? null : now - start;
}

function Step({
  step,
  running,
  visits,
  elapsed,
  handler,
  onMove,
}: {
  step: PathStep;
  running: boolean;
  visits: readonly Visit[];
  elapsed: number | null;
  handler: ReturnType<typeof workflowStep>;
  onMove?: (status: IssueStatus) => void;
}) {
  const { t } = useT("tasks");
  const locale = useLocale();
  const labelOf = useStatusLabel(useWorkspaceId());
  const handlerLabel = useStepHandlerLabel(undefined);
  const { getActorName } = useActorName();
  const [open, setOpen] = useState(false);
  const status = step.status as IssueStatus;
  const name = labelOf(status);
  const spent = (ms: number | null) => (ms == null ? null : formatDuration(ms / 1000, t(($) => $.board.less_than_minute)));
  const time = elapsed != null ? formatRunning(elapsed) : spent(step.duration);
  const here = visits.filter((visit) => visit.status === step.status);
  const who = handlerLabel(handler ?? undefined);
  const date = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-current={step.current ? "step" : undefined}
            className="flex w-full cursor-pointer flex-col items-center gap-1 rounded-md px-1 pb-1 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
          />
        }
      >
        <span className="relative flex size-4.5 items-center justify-center">
          {step.current && running && (
            <span aria-hidden className="absolute inset-0 animate-badge-live rounded-full bg-success motion-reduce:animate-none" />
          )}
          <span
            aria-hidden
            className={cn(
              "relative rounded-full",
              step.current
                ? cn("size-4", running ? "bg-success" : "bg-warning")
                : step.visited
                  ? "size-3 bg-info"
                  : "size-3 bg-background inset-ring-2 inset-ring-muted-foreground/50",
            )}
          />
        </span>
        <span className={cn("max-w-full truncate text-micro", step.current ? "font-semibold text-foreground" : "text-muted-foreground")}>
          {name}
        </span>
        <span className={cn("h-4 text-micro tabular-nums", step.current && running ? "text-success" : "text-muted-foreground")}>
          {time}
        </span>
      </PopoverTrigger>
      <PopoverContent className="w-64">
        <p className="text-body font-medium">{name}</p>
        {who && <p className="text-caption text-muted-foreground">{who}</p>}
        {here.length === 0 ? (
          <p className="text-caption text-muted-foreground">{t(($) => $.task.never_there)}</p>
        ) : (
          <ul className="flex flex-col gap-1 text-caption">
            {here.map((visit) => (
              <li key={visit.id} className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate text-muted-foreground">
                  {[visit.start == null ? null : date.format(visit.start), visit.owner ? getActorName(visit.owner.type, visit.owner.id) : null]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <span className="shrink-0 tabular-nums">{spent(visit.duration)}</span>
              </li>
            ))}
          </ul>
        )}
        {onMove && !step.current && (
          <Button
            size="sm"
            onClick={() => {
              setOpen(false);
              onMove(status);
            }}
          >
            {t(($) => $.task.move_here)}
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
