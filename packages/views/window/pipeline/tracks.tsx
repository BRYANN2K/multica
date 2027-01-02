"use client";

/**
 * One line per task, one column per studio, a mark per step. Only the lines in
 * view are drawn and only they are asked about, so thousands stay fluid.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useReducedMotion } from "@multica/core/appearance";
import { pathSteps } from "@multica/core/factory/tracks";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import type { Project } from "@multica/core/types";
import { cn } from "@multica/ui/lib/utils";
import { StepMark } from "../task-frame/step-mark";
import { useT } from "../../i18n";
import { AppLink, useNavigation } from "../../navigation";
import { useListKeys } from "../list-keys";
import { Slide } from "../slide";
import { usePipelineSteps } from "../../issues/utils/step-label";
import { Marks, studioColor, useStatusLook } from "./look";
import { useLinks, useTaskFacts, type Pipeline, type PipelineTask, type TaskFacts } from "./use-pipeline";

const ROW = 50;
const HEAD = 46;
/** Width of the names, in pixels; the marks take the rest. */
const NAMES = 228;
const GAP = 14;
/** What a column needs: its chip, then a sliver for each step. */
const minWidth = (steps: number) => 110 + steps * 8;

export function Tracks({ project, pipeline }: { project: Project; pipeline: Pipeline }) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const look = useStatusLook(wsId);
  const studios = usePipelineSteps(wsId, project.id);
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const still = useReducedMotion();
  const { tasks, columns } = pipeline;
  const scroller = useRef<HTMLDivElement>(null);

  const { steps, counts } = useMemo(() => {
    const counts = columns.map(() => 0);
    // The column of the tasks outside every studio takes its first task's steps.
    const outside = columns.map(() => 0);
    for (const { place } of tasks) {
      counts[place.column] = (counts[place.column] ?? 0) + 1;
      outside[place.column] ||= pathSteps(place.workflow).length;
    }
    const steps = columns.map((column, i) => Math.max(1, column.workflow ? pathSteps(column.workflow).length : outside[i]!));
    return { steps, counts };
  }, [columns, tasks]);
  const template = `${NAMES}px ${steps.map((n) => `minmax(${minWidth(n)}px, ${n}fr)`).join(" ")}`;
  const width = NAMES + steps.reduce((sum, n) => sum + minWidth(n) + GAP, 32);

  const list = useVirtualizer({
    count: tasks.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW,
    getItemKey: (i) => tasks[i]!.issue.id,
    overscan: 8,
    scrollMargin: HEAD,
    scrollPaddingStart: HEAD,
    initialRect: { width: 1100, height: 700 },
  });
  const items = list.getVirtualItems();
  const first = items[0]?.index ?? 0;
  const last = items.at(-1)?.index ?? -1;
  const seen = useMemo(() => tasks.slice(first, last + 1), [tasks, first, last]);
  const { of: factsOf, facts } = useTaskFacts(wsId, seen);
  const cellsOf = useLinks(wsId, pipeline, project, seen, facts);

  const [cursor, setCursor] = useState<string | null>(null);
  const focus = useRef(false);
  const href = (task: PipelineTask) => paths.issueDetail(issueRouteRef(task.issue));
  useListKeys({
    move: (by) => {
      const at = tasks.findIndex((task) => task.issue.id === cursor);
      const next = Math.min(tasks.length - 1, Math.max(0, at < 0 ? (by > 0 ? first : last) : at + by));
      if (!tasks[next]) return;
      focus.current = true;
      setCursor(tasks[next].issue.id);
      list.scrollToIndex(next, { align: "auto" });
    },
    open: () => {
      const task = tasks.find((x) => x.issue.id === cursor);
      if (task) push(href(task));
    },
  });
  useEffect(() => {
    if (!focus.current || !cursor) return;
    const row = scroller.current?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(cursor)}"]`);
    if (!row) return;
    focus.current = false;
    row.focus({ preventScroll: true });
  });

  // The column an outside task is in has no one name.
  const columnName = (i: number) => {
    const column = columns[i]!;
    if (column.studio) return look(column.key, studios).label;
    return column.workflow?.name ?? t(($) => $.pipeline.outside);
  };
  const tabbed = tasks.some((task) => task.issue.id === cursor) ? cursor : tasks[first]?.issue.id;

  return (
    <div ref={scroller} data-slot="pipeline-tracks" className="min-h-0 flex-1 overflow-auto">
      <div style={{ minWidth: width }}>
        <div
          className="sticky top-0 z-10 grid items-center border-b border-border bg-background px-4"
          style={{ gridTemplateColumns: template, columnGap: GAP, height: HEAD }}
        >
          <span className="truncate text-caption text-muted-foreground">{t(($) => $.pipeline.furthest)}</span>
          {columns.map((column, i) => {
            const studio = column.studio ? look(column.key, studios) : null;
            return (
              <h2 key={column.key || "own"} style={studioColor(studio?.color)} className="flex min-w-0 items-center gap-1.5 text-label font-semibold">
                {studio && <StepMark statusKey={column.key} category={studio.category} icon={studio.icon} className="size-3.5 shrink-0 text-(--studio)" />}
                <span className={cn("truncate", studio ? "text-(--studio)" : "text-foreground")}>{columnName(i)}</span>
                <span className="text-caption font-normal text-muted-foreground tabular-nums">{counts[i]}</span>
              </h2>
            );
          })}
        </div>
        <Slide order={tasks.map((task) => task.issue.id).join()} scroller={() => scroller.current} still={still}>
          <ul aria-label={t(($) => $.pipeline.label, { project: project.title })} className="relative" style={{ height: list.getTotalSize() }}>
            {items.map((item) => {
              const task = tasks[item.index]!;
              const facts = factsOf(task.issue);
              return (
                <li
                  key={item.key}
                  data-slide={task.issue.id}
                  className="absolute inset-x-0 top-0"
                  style={{ height: ROW, transform: `translateY(${item.start - HEAD}px)` }}
                >
                  <Track
                    look={look}
                    task={task}
                    href={href(task)}
                    facts={facts}
                    cells={cellsOf(task, facts)}
                    template={template}
                    columnName={columnName}
                    columnKey={(i) => columns[i]!.key}
                    active={task.issue.id === cursor}
                    tabbed={task.issue.id === tabbed}
                    onFocus={() => setCursor(task.issue.id)}
                  />
                </li>
              );
            })}
          </ul>
        </Slide>
      </div>
    </div>
  );
}

function Track({
  look,
  task,
  href,
  facts,
  cells,
  template,
  columnName,
  columnKey,
  active,
  tabbed,
  onFocus,
}: {
  look: ReturnType<typeof useStatusLook>;
  task: PipelineTask;
  href: string;
  facts: TaskFacts;
  cells: ReturnType<ReturnType<typeof useLinks>>;
  template: string;
  columnName: (i: number) => string;
  columnKey: (i: number) => string;
  active: boolean;
  tabbed: boolean;
  onFocus: () => void;
}) {
  const { t } = useT("factory");
  const { issue, place } = task;
  const here = cells[place.column]?.marks.find((mark) => mark.key === issue.status);
  const state = !here || here.state === "current" ? "" : t(($) => $.bar.state[here.state as Exclude<typeof here.state, "unknown">]);
  const spoken = [`${issue.identifier} ${issue.title}`, columnName(place.column), look(issue.status, place.workflow).label, state].filter(Boolean).join(", ");
  return (
    <AppLink
      href={href}
      data-row-key={issue.id}
      tabIndex={tabbed ? 0 : -1}
      aria-label={spoken}
      onFocus={onFocus}
      className={cn(
        "grid h-full items-center border-b border-border/50 px-4 outline-none hover:bg-surface-hover focus-visible:inset-ring-2 focus-visible:inset-ring-ring",
        active && "bg-surface-selected",
      )}
      style={{ gridTemplateColumns: template, columnGap: GAP }}
    >
      <span className="min-w-0 leading-tight">
        <span className="block truncate font-mono text-micro text-muted-foreground">{issue.identifier}</span>
        <span className="block truncate text-label text-foreground" title={issue.title}>
          {issue.title}
        </span>
      </span>
      {cells.map((cell, i) => {
        const studio = columnKey(i) ? look(columnKey(i)) : null;
        const unknown = cell.marks.some((mark) => mark.state === "unknown");
        return (
          <span
            key={columnKey(i) || "own"}
            style={studioColor(studio?.color ?? look(issue.status).color)}
            className="min-w-0"
            title={
              cell.from
                ? t(($) => $.pipeline.from, { studio: columnName(i), id: cell.from!.identifier })
                : unknown
                  ? t(($) => $.pipeline.unknown, { studio: columnName(i) })
                  : undefined
            }
          >
            <Marks marks={cell.marks} names={(key) => look(key, place.workflow).label} facts={facts} current={i === place.column} />
          </span>
        );
      })}
    </AppLink>
  );
}
