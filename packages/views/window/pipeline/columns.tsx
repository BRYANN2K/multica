"use client";

/** The other view of the pipeline: one column per studio, with its tasks. */

import { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useReducedMotion } from "@multica/core/appearance";
import type { NamedSteps } from "@multica/core/factory/step-name";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../i18n";
import { AppLink, useNavigation } from "../../navigation";
import { useListKeys } from "../list-keys";
import { Slide } from "../slide";
import { StepMark } from "../task-frame/step-mark";
import { usePipelineSteps } from "../../issues/utils/step-label";
import { StepChip, studioColor, useStatusLook } from "./look";
import { useTaskFacts, type Pipeline, type PipelineTask } from "./use-pipeline";

const CARD = 76;

export function Columns({ pipeline, projectId }: { pipeline: Pipeline; projectId: string }) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const { columns, tasks } = pipeline;
  const studios = usePipelineSteps(wsId, projectId);
  const byColumn = useMemo(() => {
    const out: PipelineTask[][] = columns.map(() => []);
    for (const task of tasks) out[task.place.column]?.push(task);
    return out;
  }, [columns, tasks]);
  // J and K read the columns one after the other.
  const flat = useMemo(() => byColumn.flat(), [byColumn]);
  const [cursor, setCursor] = useState<string | null>(null);
  const focus = useRef(false);
  const href = (task: PipelineTask) => paths.issueDetail(issueRouteRef(task.issue));
  useListKeys({
    move: (by) => {
      const at = flat.findIndex((task) => task.issue.id === cursor);
      const next = flat[Math.min(flat.length - 1, Math.max(0, at + by))];
      if (!next) return;
      focus.current = true;
      setCursor(next.issue.id);
    },
    open: () => {
      const task = flat.find((x) => x.issue.id === cursor);
      if (task) push(href(task));
    },
  });
  const tabbed = flat.some((task) => task.issue.id === cursor) ? cursor : flat[0]?.issue.id;

  return (
    <div data-slot="pipeline-columns" className="flex min-h-0 flex-1 gap-3 overflow-x-auto px-4 py-3">
      {columns.map((column, i) => (
        <Column
          key={column.key || "own"}
          wsId={wsId}
          studios={studios}
          columnKey={column.key}
          name={column.workflow?.name ?? t(($) => $.pipeline.outside)}
          tasks={byColumn[i]!}
          cursor={cursor}
          tabbed={tabbed}
          focus={focus}
          onCursor={setCursor}
          href={href}
        />
      ))}
    </div>
  );
}

function Column({
  wsId,
  studios,
  columnKey,
  name,
  tasks,
  cursor,
  tabbed,
  focus,
  onCursor,
  href,
}: {
  wsId: string;
  /** The pipeline, whose steps name the studios. */
  studios: NamedSteps;
  /** The studio's step; "" for a column that is none, named by `name`. */
  columnKey: string;
  name: string;
  tasks: readonly PipelineTask[];
  cursor: string | null;
  tabbed: string | null | undefined;
  focus: React.MutableRefObject<boolean>;
  onCursor: (id: string) => void;
  href: (task: PipelineTask) => string;
}) {
  const look = useStatusLook(wsId);
  const still = useReducedMotion();
  const studio = columnKey ? look(columnKey, studios) : null;
  const scroller = useRef<HTMLDivElement>(null);
  const list = useVirtualizer({
    count: tasks.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => CARD,
    getItemKey: (i) => tasks[i]!.issue.id,
    overscan: 4,
    initialRect: { width: 260, height: 700 },
  });
  const items = list.getVirtualItems();
  const first = items[0]?.index ?? 0;
  const last = items.at(-1)?.index ?? -1;
  const seen = useMemo(() => tasks.slice(first, last + 1), [tasks, first, last]);
  const { of: factsOf } = useTaskFacts(wsId, seen);

  const at = tasks.findIndex((task) => task.issue.id === cursor);
  useEffect(() => {
    if (at >= 0 && focus.current) list.scrollToIndex(at, { align: "auto" });
  }, [at, list, focus]);
  useEffect(() => {
    if (!focus.current || at < 0) return;
    const card = scroller.current?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(cursor!)}"]`);
    if (!card) return;
    focus.current = false;
    card.focus({ preventScroll: true });
  });

  return (
    <section
      aria-label={studio?.label ?? name}
      style={studioColor(studio?.color)}
      className="flex min-h-0 w-64 min-w-56 flex-1 flex-col rounded-card border border-border bg-surface/40"
    >
      <h2 className="flex h-9 shrink-0 items-center gap-1.5 border-b border-border px-2.5 text-label font-semibold">
        {studio && <StepMark statusKey={columnKey} category={studio.category} icon={studio.icon} className="size-3.5 shrink-0 text-(--studio)" />}
        <span className={cn("truncate", studio && "text-(--studio)")}>{studio?.label ?? name}</span>
        <span className="text-caption font-normal text-muted-foreground tabular-nums">{tasks.length}</span>
      </h2>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        <Slide order={tasks.map((task) => task.issue.id).join()} scroller={() => scroller.current} still={still}>
          <ul className="relative" style={{ height: list.getTotalSize() }}>
            {items.map((item) => {
              const task = tasks[item.index]!;
              const { issue } = task;
              const step = look(issue.status, task.place.workflow);
              const facts = factsOf(issue);
              const state = facts.blocked ? "blocked" : facts.held ? "held" : facts.failed ? "failed" : facts.waiting ? "waiting" : "current";
              return (
                <li
                  key={item.key}
                  data-slide={issue.id}
                  className="absolute inset-x-0 top-0 px-1.5 pt-1.5"
                  style={{ height: CARD, transform: `translateY(${item.start}px)` }}
                >
                  <AppLink
                    href={href(task)}
                    data-row-key={issue.id}
                    tabIndex={issue.id === tabbed ? 0 : -1}
                    onFocus={() => onCursor(issue.id)}
                    className={cn(
                      "flex h-full flex-col justify-center gap-1 rounded-lg border border-border bg-card px-2.5 outline-none hover:bg-surface-hover focus-visible:inset-ring-2 focus-visible:inset-ring-ring",
                      issue.id === cursor && "bg-surface-selected",
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="shrink-0 font-mono text-micro text-muted-foreground">{issue.identifier}</span>
                      <span className="truncate text-label text-foreground" title={issue.title}>
                        {issue.title}
                      </span>
                    </span>
                    <span className="flex min-w-0">
                      <StepChip name={step.label} state={state} facts={facts} />
                    </span>
                  </AppLink>
                </li>
              );
            })}
          </ul>
        </Slide>
      </div>
    </section>
  );
}
