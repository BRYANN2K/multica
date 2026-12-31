"use client";

import { memo, type ReactNode } from "react";
import type { FactoryStepLive, FactoryTask } from "@multica/core/types";
import { useWorkspacePaths } from "@multica/core/paths";
import { cn } from "@multica/ui/lib/utils";
import { ChevronRight, Layers, Plus } from "@multica/ui/icons";
import { ActorAvatar } from "../common/actor-avatar";
import { AppLink } from "../navigation";
import { useT } from "../i18n";
import { countText, durationText } from "./format";
import { HeapView } from "./heap-view";
import type { LayoutNode } from "./layout";
import type { FactoryModel, FactoryStepModel } from "./model";
import { StepGlyph } from "./step-glyph";

/** What a card shows besides its step: live, measured, edited or followed. */
export interface CardContext {
  mode: "live" | "edit" | "measures" | "follow";
  locale: string;
  me: string | null;
  hueOfAgent: (agentId: string) => number;
  /** Tasks the person can act on get their chip. */
  maxChips: number;
  onOpen: (key: string) => void;
  onFollow: (task: FactoryTask) => void;
  onToggleZone: (blockId: string) => void;
}

export interface MeasureInfo {
  seconds: number | null;
  /** 0 to 1, against the slowest step. */
  share: number;
  note: string;
  flag: "wait" | "returns" | null;
}

export interface FollowInfo {
  state: "done" | "now" | "next" | "later" | "skipped";
  line: string;
  alert: boolean;
}

export const waitsOnMe = (step: FactoryStepModel, me: string | null) => step.actor?.type === "member" && step.actor.id === me;

/** Who does a step, in words, for the card and for screen readers. */
export function useWho() {
  const { t } = useT("factory");
  return (step: FactoryStepModel, me: string | null): string => {
    const { type } = step.step.handler;
    if (step.actor) return step.actor.id === me && step.actor.type === "member" ? t(($) => $.map.you) : step.actor.name;
    if (type === "creator") return t(($) => $.map.creator);
    if (type === "project_lead") return t(($) => $.map.project_lead);
    return t(($) => $.map.nobody);
  };
}

function Who({ step, live, context }: { step: FactoryStepModel; live: FactoryStepLive | undefined; context: CardContext }) {
  const { t } = useT("factory");
  const paths = useWorkspacePaths();
  const who = useWho();
  const waits = live?.by_state.waits ?? 0;
  if (waits > 0 && waitsOnMe(step, context.me)) return <span className="truncate text-warning">{t(($) => $.map.yours)}</span>;
  const actor = step.actor;
  if (!actor) return <span className="truncate">{who(step, context.me)}</span>;
  if (actor.missing) return <span className="truncate text-destructive">{actor.name}</span>;
  const href = actor.type === "agent" ? paths.agentDetail(actor.id) : actor.type === "squad" ? paths.squadDetail(actor.id) : paths.memberDetail(actor.id);
  const asks = actor.type === "agent" && waits > 0;
  return (
    <AppLink href={href} className={cn("pointer-events-auto min-w-0 truncate rounded-xs hover:text-foreground hover:underline", asks && "text-warning")}>
      {asks ? t(($) => $.map.asks, { name: actor.name }) : who(step, context.me)}
    </AppLink>
  );
}

/** Lights of the agents at work on a step: three, then how many more. */
function Lights({ ids }: { ids: readonly string[] }) {
  // Lights of agents at work, so they move where they are big enough to.
  const { t } = useT("factory");
  if (ids.length === 0) return null;
  return (
    <span className="pointer-events-auto flex shrink-0 items-center gap-0.5">
      {ids.slice(0, 3).map((id) => (
        <ActorAvatar key={id} actorType="agent" actorId={id} size="xs" activity="running" />
      ))}
      {ids.length > 3 && <span className="text-micro text-muted-foreground tabular-nums">{t(($) => $.map.more_agents, { count: ids.length - 3 })}</span>}
    </span>
  );
}

/** Narrow chips keep their key; the color, the title and the card's own line say the rest. */
function Chip({ task, context, short }: { task: FactoryTask; context: CardContext; short: boolean }) {
  const { t } = useT("factory");
  return (
    <button
      type="button"
      onClick={() => context.onFollow(task)}
      title={`${task.identifier} ${task.title} · ${t(($) => $.state[task.state])}`}
      className={cn(
        "pointer-events-auto flex h-6 min-w-0 max-w-full items-center gap-1.5 rounded-sm bg-muted px-1.5 text-micro text-muted-foreground transition-colors hover:text-foreground",
        task.state === "waits" && "bg-warning/15 text-warning hover:text-warning",
        task.state === "failed" && "bg-destructive/15 text-destructive hover:text-destructive",
      )}
    >
      {task.running_agent_id && <ActorAvatar actorType="agent" actorId={task.running_agent_id} size="xs" profileLink={false} activity={task.state === "waits" ? "waiting" : "running"} />}
      <span className="shrink-0 font-mono">{task.identifier}</span>
      {task.state !== "idle" && <span className={short ? "sr-only" : "truncate"}>{t(($) => $.state[task.state])}</span>}
    </button>
  );
}

/** Width of a chip with its key alone, and with its state written. */
const CHIP_MIN = 70;
const CHIP_ROOM = 112;

/** Chips while the tasks fit on one line, the heap beyond. */
function Tasks({ step, live, width, context }: { step: FactoryStepModel; live: FactoryStepLive; width: number; context: CardContext }) {
  const hue = live.agent_ids[0] ? context.hueOfAgent(live.agent_ids[0]) : undefined;
  // As many chips as the card can hold whole; past that, the heap says it better.
  const fit = Math.min(context.maxChips, Math.max(1, Math.floor((width + 6) / CHIP_MIN)));
  if (live.total <= fit && live.tasks.length >= live.total) {
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        {live.tasks.map((task) => (
          <Chip key={task.id} task={task} context={context} short={width / live.tasks.length < CHIP_ROOM} />
        ))}
      </span>
    );
  }
  return (
    <span className="pointer-events-auto flex min-w-0 items-center gap-2">
      <span className="shrink-0 text-caption font-semibold text-foreground tabular-nums">{countText(live.total, context.locale)}</span>
      <button type="button" tabIndex={-1} aria-hidden onClick={() => context.onOpen(step.key)} className="min-w-0 rounded-xs">
        <HeapView byState={live.by_state} width={width - 52} rows={2} hue={hue} />
      </button>
    </span>
  );
}

const firstLine = (text: string) =>
  text
    .replace(/\{\{status:([^}]+)\}\}/g, "$1")
    .split("\n")
    .map((line) => line.replace(/^[#>*\-\s]+/, "").trim())
    .find(Boolean) ?? "";

export interface StepCardProps {
  node: LayoutNode;
  step: FactoryStepModel;
  letters: FactoryModel["letters"];
  lanes: boolean;
  live?: FactoryStepLive;
  context: CardContext;
  measure?: MeasureInfo;
  follow?: FollowInfo;
  selected: boolean;
  dimmed?: boolean;
  changed?: boolean;
  /** Editing: extra controls laid over the card. */
  children?: ReactNode;
  buttonProps?: React.ButtonHTMLAttributes<HTMLButtonElement> & { ref?: React.Ref<HTMLButtonElement> };
}

export const StepCard = memo(function StepCard({
  node,
  step,
  letters,
  lanes,
  live,
  context,
  measure,
  follow,
  selected,
  dimmed,
  changed,
  children,
  buttonProps,
}: StepCardProps) {
  const { t } = useT("factory");
  const who = useWho();
  const compact = node.h < 70;
  const gone = step.status.missing || !!step.actor?.missing;
  const waitsMine = !follow && (live?.by_state.waits ?? 0) > 0;
  const failed = !follow && (live?.by_state.failed ?? 0) > 0;
  const laneKeys = step.lanes.length ? step.lanes : Object.keys(letters);
  const label = t(($) => $.map.step_summary, {
    name: step.status.name,
    who: who(step, context.me),
    tasks: t(($) => $.map.tasks, { count: live?.total ?? 0 }),
  });
  return (
    <div
      data-step={step.key}
      className={cn(
        "group/step relative h-full w-full rounded-lg border bg-card text-left transition-[border-color,opacity] duration-150 ease-ui-out motion-reduce:transition-none",
        "border-surface-border",
        follow?.state === "now" && "border-info ring-1 ring-info",
        follow && (follow.state === "later" || follow.state === "skipped") && "opacity-50",
        follow?.alert && "border-destructive",
        !follow && context.mode !== "measures" && failed && "border-destructive/70",
        !follow && context.mode !== "measures" && !failed && waitsMine && "border-warning/80",
        measure?.flag === "wait" && "border-warning",
        measure?.flag === "returns" && "border-destructive",
        gone && "border-dashed border-destructive/60",
        changed && "border-dashed border-foreground/60",
        selected && "border-ring ring-1 ring-ring",
        dimmed && "opacity-40",
      )}
    >
      <button
        {...buttonProps}
        type="button"
        data-step-button={step.key}
        aria-label={label}
        aria-pressed={selected || undefined}
        className={cn("absolute inset-0 z-0 rounded-lg", buttonProps?.className)}
      />
      <div className={cn("pointer-events-none relative z-10 flex h-full min-w-0 flex-col", compact ? "justify-center gap-0.5 px-3" : "gap-2 p-2")}>
        <div className="flex min-w-0 items-center gap-2">
          {/* Where a followed task is, the agent's light stands for the step. */}
          {follow?.state === "now" && step.actor?.type === "agent" && !step.actor.missing ? (
            <ActorAvatar actorType="agent" actorId={step.actor.id} size={compact ? "sm" : "md"} profileLink={false} />
          ) : (
            <StepGlyph statusKey={step.key} status={step.status} size={compact ? "sm" : "md"} />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-baseline gap-2">
              <span dir="auto" className="min-w-0 flex-1 truncate text-body leading-5 font-semibold" title={step.status.name}>
                {step.status.name}
              </span>
              {lanes && step.showsLanes && !compact && (
                <span aria-hidden className="shrink-0 font-mono text-[10px] leading-4 font-medium text-muted-foreground">
                  {laneKeys.map((key) => letters[key]).join(" ")}
                </span>
              )}
              {compact && !follow && live && live.total > 0 && (
                <span className="shrink-0 text-micro font-semibold tabular-nums">{countText(live.total, context.locale)}</span>
              )}
            </div>
            <div className="flex min-w-0 items-center gap-1.5 text-caption leading-4 text-muted-foreground">
              {follow ? (
                <span className={cn("truncate", follow.alert && "text-destructive")}>{follow.line}</span>
              ) : measure?.flag ? (
                <span className={cn("truncate", measure.flag === "wait" ? "text-warning" : "text-destructive")}>
                  {measure.flag === "wait" ? t(($) => $.measures.longest_wait) : t(($) => $.measures.most_returns)}
                </span>
              ) : step.status.missing ? (
                <span className="truncate text-destructive">{t(($) => $.map.status_gone)}</span>
              ) : (
                <Who step={step} live={live} context={context} />
              )}
              {compact && !follow && live && (live.by_state.failed > 0 || live.by_state.waits > 0) && (
                <span aria-hidden className="flex shrink-0 gap-0.5">
                  {live.by_state.failed > 0 && <span className="size-1.5 rounded-xs bg-destructive" />}
                  {live.by_state.waits > 0 && <span className="size-1.5 rounded-xs bg-warning" />}
                </span>
              )}
              {!compact && context.mode === "live" && <Lights ids={(live?.agent_ids ?? []).filter((id) => id !== step.actor?.id || (live?.agent_ids.length ?? 0) > 1)} />}
            </div>
          </div>
        </div>
        {!compact && (
          <div className="flex min-h-6 min-w-0 items-center">
            {context.mode === "measures" && measure ? (
              <div className="flex w-full min-w-0 flex-col gap-1">
                <div className="flex min-w-0 items-baseline justify-between gap-2">
                  <span className="shrink-0 text-caption font-semibold whitespace-nowrap tabular-nums" title={measure.seconds === null ? t(($) => $.measures.no_data) : undefined}>
                    {durationText(measure.seconds, context.locale) || "–"}
                  </span>
                  <span className="truncate text-micro text-muted-foreground">{measure.note}</span>
                </div>
                <span aria-hidden className="h-0.5 w-full overflow-hidden rounded-full bg-muted">
                  <span className={cn("block h-full origin-left", measure.flag === "wait" ? "bg-warning" : "bg-info")} style={{ transform: `scaleX(${measure.share})` }} />
                </span>
              </div>
            ) : context.mode !== "follow" && live && live.total > 0 ? (
              <Tasks step={step} live={live} width={node.w - 20} context={context} />
            ) : context.mode !== "follow" ? (
              <span className="truncate text-caption text-muted-foreground">{firstLine(step.step.instructions)}</span>
            ) : null}
          </div>
        )}
      </div>
      {children}
    </div>
  );
});

export function FoldCard({
  node,
  name,
  total,
  live,
  context,
}: {
  node: LayoutNode;
  name: string;
  total: number;
  live: { failed: number; waits: number; working: number; queued: number; idle: number };
  context: CardContext;
}) {
  const { t } = useT("factory");
  return (
    <button
      type="button"
      data-step-button={node.id}
      aria-label={[t(($) => $.map.open_zone, { name }), ...(["failed", "waits"] as const).filter((s) => live[s]).map((s) => `${t(($) => $.state[s])} ${live[s]}`)].join(", ")}
      onClick={() => context.onToggleZone(node.id)}
      className="flex h-full w-full min-w-0 items-center gap-2 rounded-lg border border-surface-border bg-muted/40 px-2.5 text-left transition-colors hover:bg-muted"
    >
      <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-full border border-surface-border">
        <Layers className="size-3 text-muted-foreground" />
      </span>
      <span className="min-w-0 flex-1">
        <span dir="auto" className="block truncate text-body leading-5 font-semibold" title={name}>{name}</span>
        <span className="flex min-w-0 items-center gap-2 text-caption leading-4 text-muted-foreground">
          <span className="shrink-0">{t(($) => $.map.steps, { count: node.stepKeys.length })}</span>
          {live.failed > 0 && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-destructive" />}
          {live.waits > 0 && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />}
        </span>
      </span>
      {total > 0 && <span className="shrink-0 text-caption font-semibold tabular-nums">{countText(total, context.locale)}</span>}
      <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
    </button>
  );
}

/** `count` is null while the numbers are not known: a zero would be a lie. */
export function EndBlock({ count, context, onOpen }: { count: number | null; context: CardContext; onOpen: () => void }) {
  const { t } = useT("factory");
  return (
    <button
      type="button"
      data-step-button="done"
      onClick={onOpen}
      className="flex h-full w-full flex-col items-center justify-center rounded-lg text-center transition-colors hover:bg-muted/50"
    >
      <span className="text-title-lg leading-7 font-semibold tabular-nums">{count === null ? "–" : countText(count, context.locale)}</span>
      <span className="text-caption text-muted-foreground">{t(($) => $.map.done, { count: count ?? 0 })}</span>
    </button>
  );
}

export function LanesBand({
  model,
  counts,
  atWork,
  active,
  selected,
  onSelect,
}: {
  model: FactoryModel;
  /** Null when the loaded tasks are not all of them. */
  counts: Record<string, number> | null;
  /** The agents running a task of each lane; their lights show on it. */
  atWork?: Record<string, string[]>;
  /** Following a task: the lane it takes. */
  active?: string | null;
  selected?: string | null;
  onSelect?: (key: string) => void;
}) {
  const { t } = useT("factory");
  return (
    <div role="list" aria-label={t(($) => $.map.lanes)} className="flex h-full min-w-0 gap-2 overflow-x-auto rounded-lg border border-surface-border bg-card p-1.5">
      {model.lanes.map((lane) => (
        <button
          role="listitem"
          key={lane.key}
          type="button"
          onClick={() => onSelect?.(lane.key)}
          aria-current={active === lane.key || undefined}
          aria-pressed={selected === lane.key || undefined}
          title={lane.rule}
          className={cn(
            "flex min-w-32 flex-1 items-center gap-2 rounded-md px-2 text-left transition-colors hover:bg-muted/60",
            active && active !== lane.key && "opacity-40",
            (active === lane.key || selected === lane.key) && "bg-muted",
          )}
        >
          <span aria-hidden className={cn("flex size-6 shrink-0 items-center justify-center rounded-sm bg-muted font-mono text-micro font-semibold", active === lane.key && "bg-info text-card")}>
            {model.letters[lane.key]}
          </span>
          <span className="min-w-0 flex-1">
            <span dir="auto" className="block truncate text-body leading-4 font-semibold">{lane.name}</span>
            <span dir="auto" className="block truncate text-caption leading-4 text-muted-foreground">{lane.rule ?? (lane.key === model.defaultLane ? t(($) => $.map.lanes_default) : "")}</span>
          </span>
          {atWork?.[lane.key] && (
            <span className="flex shrink-0 items-center gap-0.5">
              {atWork[lane.key]!.slice(0, 3).map((id) => (
                <ActorAvatar key={id} actorType="agent" actorId={id} size="xs" profileLink={false} activity="running" />
              ))}
            </span>
          )}
          {counts && <span className="shrink-0 text-caption text-muted-foreground tabular-nums">{counts[lane.key] ?? 0}</span>}
        </button>
      ))}
    </div>
  );
}

export function AddStepCard({ onClick }: { onClick: () => void }) {
  const { t } = useT("factory");
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-24 w-full max-w-sm items-center justify-center gap-2 rounded-lg border border-dashed border-surface-border text-body font-medium text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
    >
      <Plus aria-hidden className="size-4" />
      {t(($) => $.edit.add_first)}
    </button>
  );
}
