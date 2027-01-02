"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { paletteColor } from "@multica/core/appearance";
import { useAuthStore } from "@multica/core/auth";
import { issueCardFactsOptions } from "@multica/core/factory/card-facts";
import { projectPipelineOptions } from "@multica/core/factory/queries";
import { taskHolder, taskSteps, type TaskStepState } from "@multica/core/factory/task-steps";
import { useWorkspaceId } from "@multica/core/hooks";
import { defaultWorkflow, issueWorkflowListOptions } from "@multica/core/issue-workflows";
import { issueDetailOptions, issueTimelineOptions } from "@multica/core/issues/queries";
import { projectListOptions } from "@multica/core/projects/queries";
import type { FactoryWorkflow, Issue, IssueStatusCategory } from "@multica/core/types";
import { Ban, Check, ChevronRight, CircleAlert, Pause, Undo2 } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../../common/actor-avatar";
import { historyOf } from "../../factory/history";
import { useFactoryNames } from "../../factory/use-factory";
import { useT } from "../../i18n";
import { stepHandlerActor, useStepHandlerLabel } from "../../workflows/step-handler";
import { arrowTarget, wheelSideways } from "./scroll";
import { StepMark } from "./step-mark";

export interface FrameHolder {
  /** The signed-in member. */
  you?: boolean;
  /** Empty for a holder that only has a name, such as the project lead. */
  actor?: { type: "agent" | "squad" | "member"; id: string };
  name: string;
}

export interface StepBarStep {
  key: string;
  name: string;
  category: IssueStatusCategory;
  icon: string | null;
  state: TaskStepState;
  current: boolean;
  returns: number;
  missing: boolean;
  /** Who has the task on the current step, and who the step hands to elsewhere. */
  holder: FrameHolder | null;
  /** When a task stops at an optional step, in the workflow's own words. */
  condition?: string;
}

/** The steps a person can look back at. */
const openable = (step: StepBarStep) => !step.current && step.state === "passed";

const BAR = "flex h-9.5 w-full min-w-0 shrink-0 items-center gap-1 border-b border-border px-3 text-caption";

const TONE: Record<TaskStepState, string> = {
  passed: "text-foreground",
  current: "bg-(--step-color)/15 text-foreground",
  waiting: "bg-warning/15 text-warning",
  skipped: "text-muted-foreground opacity-50",
  optional: "text-muted-foreground opacity-50",
  bypassed: "text-muted-foreground opacity-50",
  upcoming: "text-muted-foreground",
  held: "bg-warning/15 text-warning",
  blocked: "bg-status-blocked/15 text-status-blocked",
  failed: "bg-destructive/10 text-destructive",
};

export interface StepBarViewProps {
  /** Names the bar: "Steps of ABC-1". */
  identifier: string;
  steps: readonly StepBarStep[];
  /** The passed step being looked at; null for the one the task is on. */
  lookedAt: string | null;
  /** Only says which step to look at: nothing about the task changes. */
  onLook: (stepKey: string | null) => void;
  /** The studio's color. */
  color?: string;
  className?: string;
}

/** The steps of a task's workflow in one line that scrolls and never wraps. */
export function StepBarView({ identifier, steps, lookedAt, onLook, color, className }: StepBarViewProps) {
  const { t } = useT("factory");
  const bar = useRef<HTMLDivElement>(null);
  const looked = steps.find((s) => s.key === lookedAt && openable(s)) ?? steps.find((s) => s.current);
  const lookedKey = looked?.key ?? steps[0]?.key;
  // One tab stop: the arrows move inside.
  const [focused, setFocused] = useState<string | null>(null);
  const tabbed = steps.some((s) => s.key === focused) ? focused : lookedKey;

  const order = steps.map((s) => s.key).join("\n");
  useLayoutEffect(() => {
    const box = bar.current;
    if (!box) return;
    const center = () => {
      const step = box.querySelector<HTMLElement>("[data-looked]");
      if (step) box.scrollLeft = step.offsetLeft - (box.clientWidth - step.offsetWidth) / 2;
    };
    center();
    if (typeof ResizeObserver === "undefined") return;
    const resized = new ResizeObserver(center);
    resized.observe(box);
    return () => resized.disconnect();
  }, [lookedKey, order]);
  useEffect(() => setFocused(null), [identifier]);

  const holderWords = (step: StepBarStep) => {
    const { holder } = step;
    if (step.current && (step.state === "waiting" || step.state === "held"))
      return !holder || holder.you ? t(($) => $.bar.waits_you) : t(($) => $.bar.waits_for, { name: holder.name });
    if (!holder) return "";
    if (holder.you) return t(($) => $.bar.held_by_you);
    return step.current
      ? t(($) => $.bar.held_by, { name: holder.name })
      : t(($) => $.bar.handled_by, { name: holder.name });
  };

  return (
    <div
      ref={bar}
      role="toolbar"
      aria-label={t(($) => $.bar.label, { id: identifier })}
      data-slot="step-bar"
      className={cn(BAR, "relative overflow-x-auto [scrollbar-width:none]", className)}
      style={{ "--step-color": color ?? "var(--brand)" } as CSSProperties}
      onWheel={wheelSideways}
      onKeyDown={(event) => {
        const buttons = [...event.currentTarget.querySelectorAll("button")];
        const next = arrowTarget(event, buttons.indexOf(event.target as HTMLButtonElement), buttons.length);
        if (next === null) return;
        event.preventDefault();
        buttons[next]?.focus();
      }}
    >
      {steps.map((step, index) => {
        const here = step.current && step.state !== "passed";
        const name = [
          step.name,
          here ? t(($) => $.bar.state.current) : t(($) => $.bar.state[step.state]),
          // "waiting" is said by who it waits for.
          here && step.state !== "current" && step.state !== "waiting" ? t(($) => $.bar.state[step.state]) : "",
          step.condition,
          holderWords(step),
          step.returns > 0 ? t(($) => $.bar.returns, { count: step.returns }) : "",
          step.missing ? t(($) => $.bar.missing) : "",
        ]
          .filter(Boolean)
          .join(", ");
        const isLooked = step.key === lookedKey;
        return (
          <div key={step.key} className="contents">
            {index > 0 && <ChevronRight aria-hidden className="size-2.5 shrink-0 text-faint-foreground" />}
            <button
              type="button"
              aria-label={name}
              title={name}
              aria-current={step.current ? "step" : undefined}
              aria-pressed={openable(step) ? isLooked : undefined}
              aria-disabled={openable(step) || step.current ? undefined : true}
              data-state={step.state}
              data-looked={isLooked || undefined}
              tabIndex={step.key === tabbed ? 0 : -1}
              onFocus={() => setFocused(step.key)}
              onClick={() => {
                if (step.current) onLook(null);
                else if (openable(step)) onLook(step.key);
              }}
              className={cn(
                "flex h-6.5 shrink-0 items-center gap-1.5 rounded-md px-1.75 font-medium whitespace-nowrap",
                "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-ring",
                "aria-disabled:cursor-default not-aria-disabled:cursor-pointer not-aria-disabled:hover:bg-accent",
                TONE[step.state],
                isLooked && "inset-ring-1 inset-ring-foreground/20",
              )}
            >
              <Mark step={step} />
              {step.state !== "skipped" && <span>{step.name}</span>}
              {step.returns > 0 && (
                <span aria-hidden data-slot="step-returns" className="flex items-center gap-0.5 text-micro text-warning tabular-nums">
                  <Undo2 className="size-2.5" />
                  {step.returns > 1 && step.returns}
                </span>
              )}
            </button>
          </div>
        );
      })}
    </div>
  );
}

function Mark({ step }: { step: StepBarStep }) {
  const size = "size-3.25 shrink-0";
  switch (step.state) {
    case "passed":
      return <Check aria-hidden className={cn(size, "text-success")} />;
    case "held":
      return <Pause aria-hidden className={size} />;
    case "blocked":
      return <Ban aria-hidden className={size} />;
    case "failed":
      return <CircleAlert aria-hidden className={size} />;
    case "current":
      // The agent's light; a person or nobody leaves the step's own icon.
      if (step.holder?.actor && step.holder.actor.type !== "member")
        return (
          <span aria-hidden className="flex shrink-0">
            <ActorAvatar actorType={step.holder.actor.type} actorId={step.holder.actor.id} size="xs" profileLink={false} />
          </span>
        );
  }
  return (
    <StepMark
      statusKey={step.key}
      category={step.category}
      icon={step.icon}
      className={cn(size, step.state === "current" && "text-(--step-color)")}
    />
  );
}

export interface StepBarProps {
  issueId: string;
  lookedAt: string | null;
  onLook: (stepKey: string | null) => void;
  className?: string;
}

/** The step bar of any task, from its workflow and its history. */
export function StepBar({ issueId, ...props }: StepBarProps) {
  const wsId = useWorkspaceId();
  const { data: issue } = useQuery(issueDetailOptions(wsId, issueId));
  // The bar keeps its height while the task loads.
  if (!issue) return <div aria-hidden className={cn(BAR, props.className)} />;
  return <TaskBar issue={issue} {...props} />;
}

function TaskBar({ issue, ...props }: Omit<StepBarProps, "issueId"> & { issue: Issue }) {
  const { steps, color } = useTaskStepBar(issue);
  if (!steps) return <div aria-hidden className={cn(BAR, props.className)} />;
  return <StepBarView identifier={issue.identifier} steps={steps} color={color} {...props} />;
}

/** What the bar of one task shows; `steps` is null until its workflow is known. */
export function useTaskStepBar(issue: Issue): { steps: StepBarStep[] | null; color: string | undefined } {
  const wsId = useWorkspaceId();
  const { t } = useT("factory");
  const me = useAuthStore((s) => s.user?.id) ?? null;
  const workflows = useQuery(issueWorkflowListOptions(wsId)).data as FactoryWorkflow[] | undefined;
  const projects = useQuery(projectListOptions(wsId)).data;
  const project = projects?.find((p) => p.id === issue.project_id);
  const workflow =
    workflows?.find((w) => w.id === issue.workflow_id) ??
    workflows?.find((w) => w.id === project?.workflow_id) ??
    (defaultWorkflow(workflows) as FactoryWorkflow | null);
  const names = useFactoryNames(workflow);
  const timeline = useQuery(issueTimelineOptions(issue.id)).data;
  const facts = useQuery(issueCardFactsOptions(wsId, [issue.id])).data?.byId.get(issue.id);
  const pipeline = useQuery({ ...projectPipelineOptions(wsId, issue.project_id ?? ""), enabled: !!issue.project_id }).data;
  const handlerLabel = useStepHandlerLabel(project);
  if (!workflow) return { steps: null, color: undefined };

  let history;
  if (timeline) {
    // A task set aside or finished and taken up again did not "come back".
    const order = workflow.steps.map((s) => s.status_key).filter((k) => !["blocked", "done", "cancelled"].includes(k));
    const read = historyOf(timeline, issue, order);
    const left = [...read.steps].filter(([key]) => key !== issue.status).sort((a, b) => b[1].last - a[1].last)[0];
    history = { visited: new Set(read.steps.keys()), returns: read.returns, lastLeft: left?.[0] };
  }

  const category = issue.status_category ?? names.statusOf(issue.status).category;
  // A cancelled task is over too, but its step is not a success.
  const over = category === "done" || category === "closed";
  const hold = facts?.hold ?? null;
  const state = facts?.run?.state ?? "idle";
  const now = taskHolder({
    state,
    assigneeType: issue.assignee_type,
    assigneeId: issue.assignee_id,
    runningAgentId: state === "working" ? facts?.run?.agent_id : null,
    holdPersonId: hold?.person_id,
    me,
  });
  const holder: FrameHolder | null = !now.holder
    ? null
    : now.holder.kind === "you"
      ? { you: true, name: t(($) => $.bar.you) }
      : { actor: { type: now.holder.kind, id: now.holder.id }, name: names.actorOf(now.holder.kind, now.holder.id).name };

  const steps = taskSteps({
    steps: workflow.steps,
    lanes: workflow.lanes,
    defaultLaneKey: workflow.default_lane_key,
    status: issue.status,
    laneKey: issue.lane_key,
    history,
    done: category === "done",
    blocked: !over && (issue.blocked_by ?? []).some((b) => !b.closed),
    held: !over && !!hold,
    failed: !over && state === "failed",
    waiting: !over && now.waiting,
  }).map((step): StepBarStep => {
    const status = names.statusOf(step.key);
    const definition = workflow.steps.find((s) => s.status_key === step.key);
    const handler = () => {
      const actor = stepHandlerActor(definition, project);
      const label = handlerLabel(definition);
      if (!label) return null;
      if (actor?.type === "member" && actor.id === me) return { you: true, actor, name: t(($) => $.bar.you) };
      return { actor: actor ?? undefined, name: label };
    };
    return {
      ...step,
      name: status.name,
      category: status.category,
      icon: status.icon,
      holder: step.current ? holder : handler(),
      condition: definition?.optional ? definition.condition : undefined,
    };
  });

  const studio = pipeline?.studios.find((s) => s.workflow_id === workflow.id);
  return { steps, color: paletteColor(studio?.color) || undefined };
}
