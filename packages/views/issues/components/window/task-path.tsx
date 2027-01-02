"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useWorkspaceId } from "@multica/core/hooks";
import { workflowStep } from "@multica/core/issue-workflows";
import { useSendBackStore } from "@multica/core/panel";
import type { AgentTask, Issue, IssueStatus, TimelineEntry } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { Button } from "@multica/ui/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { ChevronDown, ChevronLeft, ChevronRight } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useDurationFormat } from "../../../common/duration";
import { useLocale, useT } from "../../../i18n";
import { useStepHandlerLabel } from "../../../workflows/step-handler";
import { useStepLabel } from "../../utils/step-label";
import { workflowHistory, type Visit } from "../../utils/workflow-history";
import { laneOf, useTaskWorkflow } from "../task-flow";
import { runningTask } from "./facts";
import { SendBackDialog } from "./send-back";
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
  const labelOf = useStepLabel(useWorkspaceId(), workflow);
  const running = !!runningTask(tasks);
  const now = useTick(running ? 1000 : IDLE_TICK_MS);
  const history = useMemo(() => workflowHistory({ issue, timeline, tasks }, now), [issue, timeline, tasks, now]);
  const frame = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // Whether the path is wider than its place, and how many steps each edge hides.
  const [edges, setEdges] = useState({ over: false, before: 0, after: 0 });
  // A step's width in a path too wide: a whole number of them fills the place.
  const [cell, setCell] = useState(STEP_MIN_WIDTH);
  // A lane skips steps; one the task has been through stays.
  const lane = workflow ? laneOf(workflow, issue)?.key : undefined;
  const onPath = (workflow?.steps ?? []).filter(
    (s) => !lane || !s.lane_keys?.length || s.lane_keys.includes(lane) || s.status_key === issue.status || history.visits.some((v) => v.status === s.status_key),
  );
  const { steps, returns } = taskPath(
    onPath.map((s) => s.status_key),
    issue.status,
    history.visits,
  );
  const count = steps.length;
  const here = steps.findIndex((step) => step.current);
  const shown = !!workflow;
  // A path wider than the page opens on the step the task is in, not on the first.
  useEffect(() => {
    const box = scroller.current;
    const outer = frame.current;
    if (!box || !outer) return;
    const fit = () => Math.max(1, Math.floor(box.clientWidth / STEP_MIN_WIDTH));
    const measure = () => {
      const view = box.getBoundingClientRect();
      const places = [...box.querySelectorAll("li")].map((li) => li.getBoundingClientRect());
      // Read off the frame: the edges themselves take room from the scroller.
      const over = outer.clientWidth > 0 && outer.clientWidth < places.length * STEP_MIN_WIDTH;
      const before = places.filter((place) => place.left < view.left - 1).length;
      const after = places.filter((place) => place.right > view.right + 1).length;
      setEdges((old) => (old.over === over && old.before === before && old.after === after ? old : { over, before, after }));
    };
    const center = () => {
      if (box.clientWidth > 0) setCell(box.clientWidth / fit());
      // It starts on a step, so none is cut in two.
      if (here >= 0) box.scrollLeft = Math.max(0, here - Math.floor((fit() - 1) / 2)) * cell;
      measure();
    };
    center();
    box.addEventListener("scroll", measure, { passive: true });
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(center);
    resized?.observe(box);
    resized?.observe(outer);
    return () => {
      box.removeEventListener("scroll", measure);
      resized?.disconnect();
    };
  }, [shown, issue.id, count, here, edges.over, cell]);
  const move = (direction: 1 | -1) => {
    const box = scroller.current;
    if (box) box.scrollLeft += direction * cell * Math.max(1, Math.floor(box.clientWidth / cell) - 1);
  };
  if (!workflow) return null;
  const at = (index: number) => `${((index + 0.5) / count) * 100}%`;
  const lanes = returns.reduce((most, back) => Math.max(most, back.lane + 1), 0);
  const reached = steps.reduce((last, step, i) => (step.visited || step.current ? i : last), 0);
  // The top padding is the room the live halo grows into: a scroller clips it.
  return (
    <div ref={frame} data-find-ignore className="flex min-w-0 items-end gap-1">
      {edges.over && (
        <Edge count={edges.before} side="before" label={t(($) => $.task.steps_before, { count: edges.before })} onClick={() => move(-1)} />
      )}
      {onMove && <SendBackDialog issue={issue} />}
      <div ref={scroller} data-slot="task-path" className="min-w-0 flex-1 overflow-x-auto pt-4 [scrollbar-width:none]">
        <div style={{ minWidth: count * (edges.over ? cell : STEP_MIN_WIDTH) }}>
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
            {steps.map((step, index) => (
              <li key={step.status} className="relative min-w-0 flex-1">
                <Step
                  step={step}
                  running={running}
                  visits={history.visits}
                  elapsed={step.current && running ? runElapsed(history.visits, now) : null}
                  name={labelOf(step.status)}
                  handler={workflowStep(workflow, step.status)}
                  onMove={onMove}
                  issueId={issue.id}
                  earlier={index < here}
                />
              </li>
            ))}
          </ol>
        </div>
      </div>
      {edges.over && (
        <Edge count={edges.after} side="after" label={t(($) => $.task.steps_after, { count: edges.after })} onClick={() => move(1)} />
      )}
    </div>
  );
}

/** How many steps the path hides on one side, and the way to them. */
function Edge({ count, side, label, onClick }: { count: number; side: "before" | "after"; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={count === 0}
      onClick={onClick}
      // Its room is kept at the end of the way, so the steps do not move under the pointer.
      className="flex h-14 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-micro tabular-nums text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring disabled:invisible"
    >
      {side === "before" && <ChevronLeft aria-hidden className="size-3.5" />}
      {count}
      {side === "after" && <ChevronRight aria-hidden className="size-3.5" />}
    </button>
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
  name,
  handler,
  onMove,
  issueId,
  earlier,
}: {
  step: PathStep;
  running: boolean;
  visits: readonly Visit[];
  elapsed: number | null;
  name: string;
  handler: ReturnType<typeof workflowStep>;
  onMove?: (status: IssueStatus) => void;
  issueId: string;
  /** Before the current step: going there is sending the task back. */
  earlier: boolean;
}) {
  const { formatDuration } = useDurationFormat();
  const { t } = useT("tasks");
  const askSendBack = useSendBackStore((s) => s.ask);
  const locale = useLocale();
  const handlerLabel = useStepHandlerLabel(undefined);
  const { getActorName } = useActorName();
  const [open, setOpen] = useState(false);
  const status = step.status as IssueStatus;
  const spent = (ms: number | null) => (ms == null ? null : formatDuration(ms));
  const time = elapsed != null ? formatDuration(elapsed) : spent(step.duration);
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
              if (earlier) askSendBack(issueId, status);
              else onMove(status);
            }}
          >
            {earlier ? t(($) => $.task.send_back_to, { step: name }) : t(($) => $.task.move_here)}
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
