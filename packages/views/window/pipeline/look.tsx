"use client";

/** How a studio and a step are shown: named and drawn by the workflow that lists them, coloured by the status catalog. */

import { useCallback, type CSSProperties } from "react";
import { paletteColor } from "@multica/core/appearance";
import type { Mark } from "@multica/core/factory/tracks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../../common/actor-avatar";
import { stepLook, type NamedSteps } from "@multica/core/factory/step-name";
import { useStatusLabel } from "../../issues/utils/status-label";
import type { TaskFacts } from "./use-pipeline";

export function useStatusLook(wsId: string) {
  const catalog = useIssueStatuses(wsId);
  const label = useStatusLabel(wsId);
  return useCallback(
    (key: string, workflow?: NamedSteps) => {
      const { name, icon } = stepLook(workflow, key, { name: label(key), icon: catalog.iconOf(key) });
      return { label: name, icon, category: catalog.categoryOf(key), color: paletteColor(catalog.colorOf(key)) ?? undefined };
    },
    [catalog, label],
  );
}

export const studioColor = (color: string | undefined) => ({ "--studio": color ?? "var(--muted-foreground)" }) as CSSProperties;

const CHIP: Partial<Record<Mark["state"], string>> = {
  waiting: "border-warning/60 bg-warning/12 text-warning",
  held: "border-warning/60 bg-warning/12 text-warning",
  failed: "border-destructive/60 bg-destructive/10 text-destructive",
  blocked: "border-status-blocked/60 bg-status-blocked/12 text-status-blocked",
};

/** Where a task stands: its step, with the light of the agent that holds it. */
export function StepChip({ name, state, facts, className }: { name: string; state: Mark["state"]; facts: TaskFacts; className?: string }) {
  const holder = facts.holder;
  const agent = state === "current" && holder && holder.kind !== "you" && holder.kind !== "member" ? holder : null;
  return (
    <span
      data-slot="track-chip"
      data-state={state}
      className={cn(
        "flex h-5.5 max-w-40 shrink-0 items-center gap-1.5 rounded-md border px-1.75 text-caption font-medium",
        CHIP[state] ?? "border-(--studio)/60 bg-(--studio)/15 text-foreground",
        className,
      )}
    >
      {agent && (
        <span aria-hidden className="flex shrink-0">
          <ActorAvatar actorType={agent.kind} actorId={agent.id} size="xs" profileLink={false} />
        </span>
      )}
      <span className="truncate">{name}</span>
    </span>
  );
}

const HERE: ReadonlySet<Mark["state"]> = new Set(["current", "waiting", "held", "failed", "blocked"]);

const BAR: Partial<Record<Mark["state"], string>> = {
  passed: "bg-(--studio)/55",
};

/** Pixels between two marks, as `gap-1`. */
const GAP = 4;
/** Where the round ends of a mark begin. */
const END = 2.5;

/**
 * The dashed outlines of a studio nothing is known of, all in one element. A
 * dashed round border is a path drawn for each mark on each frame, and a screen
 * of tracks holds hundreds: three gradients, repeated, cost next to nothing.
 */
const unknownMarks = (count: number): CSSProperties => {
  const wide = `calc((100% - ${GAP * (count - 1)}px) / ${count} - 0.02px)`;
  const inner = `calc((100% - ${(GAP + 2 * END) * (count - 1)}px) / ${count} - 0.02px)`;
  const dashes = "repeating-linear-gradient(90deg, var(--border) 0 3px, transparent 3px 5px)";
  const ends = "linear-gradient(90deg, var(--border) 1px, transparent 1px calc(100% - 1px), var(--border) calc(100% - 1px))";
  return {
    minWidth: count * 4 + GAP * (count - 1),
    paddingInline: END,
    backgroundImage: `${dashes}, ${dashes}, ${ends}`,
    backgroundSize: `${inner} 1px, ${inner} 1px, ${wide} 3px`,
    backgroundPosition: "0 0, 0 100%, 0 50%",
    backgroundRepeat: "space no-repeat",
    backgroundOrigin: "content-box, content-box, border-box",
  };
};

/** One small mark per step of a studio, the current one as its chip. */
export function Marks({ marks, names, facts, current }: { marks: readonly Mark[]; names: (key: string) => string; facts: TaskFacts; current: boolean }) {
  // The current step is the one a task stands on, whatever stops it there.
  const at = current ? marks.findIndex((m) => HERE.has(m.state)) : -1;
  // Nothing says the task was in this studio: then that holds for each of its steps.
  const unknown = marks.length > 0 && marks.every((m) => m.state === "unknown");
  if (unknown) return <i aria-hidden data-state="unknown" data-steps={marks.length} className="block h-1.75" style={unknownMarks(marks.length)} />;
  return (
    <span aria-hidden className="flex min-w-0 items-center gap-1">
      {marks.map((mark, i) =>
        i === at ? (
          <StepChip key={mark.key} name={names(mark.key)} state={mark.state} facts={facts} />
        ) : mark.state === "skipped" || mark.state === "optional" || mark.state === "bypassed" ? (
          <i key={mark.key} data-state={mark.state} className="size-1 shrink-0 rounded-full bg-muted-foreground/40" />
        ) : (
          <i key={mark.key} data-state={mark.state} className={cn("h-1.75 min-w-1 flex-1 rounded-sm", BAR[mark.state] ?? "bg-muted")} />
        ),
      )}
    </span>
  );
}
