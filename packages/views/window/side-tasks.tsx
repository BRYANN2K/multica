"use client";

// The projects of the side list: always in sight, one row each, with the few
// tasks that wait for the person. Those that run show under their agent, and
// here too when the person asks for it. Every other task is in the factory.

import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import { chatSessionsOptions } from "@multica/core/chat/queries";
import { useModalStore } from "@multica/core/modals";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { withoutStart, type PlanCard } from "@multica/core/projects/plan";
import { getShortcutPlatform } from "@multica/core/shortcuts";
import { useSideListStore } from "@multica/core/window";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { ChevronRight, Monitor, Plus } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../i18n";
import { IssueActionsContextMenu, IssueContextMenuProvider } from "../issues/actions";
import { AppLink, useNavigation } from "../navigation";
import { useDecisionsByProject } from "../projects/components/plan/use-decisions";
import type { Plan } from "../projects/components/plan/use-plan";
import { SideDrag } from "./side-drag";
import { NO_PROJECT, pickTasks, sideState } from "./side-model";
import { ProjectRow, useProjectOrder, type SideProjectRow } from "./side-projects";
import { SIDE_CHOSEN, SIDE_FOCUS, SIDE_ICON_BUTTON } from "./side-styles";
import { TaskMark } from "./task-mark";
import { useHeld } from "./use-held";
import { wholeRows } from "./whole-rows";
import { useWindowHost } from "./window-host";

const PROJECT_HEIGHT = 32;
const TASK_HEIGHT = 28;
const SECTION = "section:projects";

type SideRow =
  | ({ kind: "project" } & SideProjectRow)
  | { kind: "task"; key: string; projectKey: string; card: PlanCard };

/** The segment after `/issues/` of the page on screen. */
function issueOnPath(pathname: string, base: string): string | null {
  if (!pathname.startsWith(`${base}/`)) return null;
  const segment = pathname.slice(base.length + 1).split("/")[0];
  return segment ? decodeURIComponent(segment) : null;
}

/** Memoised: the list renders at each scroll step, a mounted row has nothing new to show then. */
const TaskRow = memo(function TaskRow({
  card,
  project,
  current,
  tabIndex,
  onFocus,
}: {
  card: PlanCard;
  project: string | null;
  current: boolean;
  tabIndex: number;
  onFocus: (key: string) => void;
}) {
  const { t } = useT("pilot");
  const paths = useWorkspacePaths();
  const state = sideState(card);

  return (
    <IssueActionsContextMenu issue={card.issue}>
      <AppLink
        href={paths.issueDetail(issueRouteRef(card.issue))}
        data-side-row={card.issue.id}
        tabIndex={tabIndex}
        onFocus={() => onFocus(card.issue.id)}
        aria-current={current ? "page" : undefined}
        title={card.issue.title}
        className={cn("flex h-full items-center gap-2 rounded-md px-2 text-body hover:bg-surface-hover", SIDE_FOCUS, current && SIDE_CHOSEN)}
      >
        <TaskMark state={state} label={t(($) => $.side.state[state])} />
        <span className="min-w-0 flex-1 truncate text-foreground">{withoutStart(card.issue.title, project)}</span>
      </AppLink>
    </IssueActionsContextMenu>
  );
});

export function SideTasks({ wsId, plan, guest }: { wsId: string; plan: Plan; guest: boolean }) {
  const { t } = useT("pilot");
  const { t: tWindow } = useT("window");
  const paths = useWorkspacePaths();
  const { pathname } = useNavigation();
  const host = useWindowHost();
  // The main discussion of each project that has one.
  const { data: chats } = useQuery({
    ...chatSessionsOptions(wsId),
    enabled: !guest,
    select: (sessions) =>
      new Map(sessions.filter((s) => s.is_project_main && s.project_id && s.status !== "archived").map((s) => [s.project_id!, s.id])),
  });
  const counts = useDecisionsByProject(wsId, !guest);
  const folded = useSideListStore((s) => s.folded);
  const setFolded = useSideListStore((s) => s.setFolded);
  const limit = useSideListStore((s) => s.tasksPerProject);
  const running = useSideListStore((s) => s.runningUnderProjects);
  const order = useProjectOrder(wsId, guest, plan.projects);
  const closed = !!folded[SECTION];

  // Which tasks show stays the same while the person is on the list.
  const choice = useMemo(
    () => JSON.stringify([...pickTasks(plan.cards, new Set(plan.projects.map((p) => p.id)), { limit, running })]),
    [plan.cards, plan.projects, limit, running],
  );
  const { value: held, hold } = useHeld(choice, `${limit}:${running}:${plan.loading}`);
  const cardById = useMemo(() => new Map(plan.cards.map((card) => [card.issue.id, card])), [plan.cards]);

  const rows = useMemo(() => {
    if (closed) return [];
    const picked = new Map(JSON.parse(held) as [string, string[]][]);
    const rows: SideRow[] = [];
    const add = (key: string, project: SideProjectRow["project"]) => {
      const tasks = (picked.get(key) ?? []).flatMap((id) => cardById.get(id) ?? []);
      const waiting = counts && (counts.get(project ? key : "") ?? 0);
      // Tasks without a project have a row only when there is something to say.
      if (!project && tasks.length === 0 && !waiting) return;
      const isFolded = !!folded[key];
      rows.push({ kind: "project", key, project, folded: isFolded, foldable: tasks.length > 0, waiting });
      if (!isFolded) for (const card of tasks) rows.push({ kind: "task", key: card.issue.id, projectKey: key, card });
    };
    for (const project of order.projects) add(project.id, project);
    add(NO_PROJECT, null);
    return rows;
  }, [closed, held, cardById, counts, folded, order.projects]);

  const looseTools = host?.looseTools ?? 0;
  const thisMachine = tWindow(($) => (getShortcutPlatform() === "macos" ? $.side.this_mac : $.side.this_computer));
  // The headers that can be moved, as they read on screen.
  const movable = useMemo(
    () => rows.filter((row) => row.kind === "project" && order.members.has(row.key)).map((row) => row.key),
    [rows, order.members],
  );
  const projectTitles = useMemo(() => new Map(plan.projects.map((p) => [p.id, p.title])), [plan.projects]);

  // The task on screen: what the window shows, else what the address names.
  const onScreen = host?.place.kind === "issue" ? host.place.id : issueOnPath(pathname, paths.issues());
  const isCurrent = (card: PlanCard) => !!onScreen && (card.issue.id === onScreen || card.issue.identifier === onScreen);

  const [dragged, setDragged] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const currentRow = rows.find((row) => row.kind === "task" && isCurrent(row.card));
  const stop = rows.some((row) => row.key === focused) ? focused : (currentRow?.key ?? rows[0]?.key ?? null);
  const stopIndex = rows.findIndex((row) => row.key === stop);
  // The row that takes Tab and the one being dragged stay mounted, wherever the list is scrolled.
  const dragIndex = dragged ? rows.findIndex((row) => row.key === dragged) : -1;
  const keepStop = useCallback(
    (range: Range) => {
      const indexes = new Set(defaultRangeExtractor(range));
      for (const index of [stopIndex, dragIndex]) if (index >= 0) indexes.add(index);
      return [...indexes].sort((a, b) => a - b);
    },
    [stopIndex, dragIndex],
  );
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const listRef = useCallback((node: HTMLDivElement | null) => {
    scrollRef.current = node;
    const release = wholeRows(node);
    return () => {
      release?.();
      scrollRef.current = null;
    };
  }, []);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => (rows[index]?.kind === "project" ? PROJECT_HEIGHT : TASK_HEIGHT),
    getItemKey: (index) => `${rows[index]!.kind}:${rows[index]!.key}`,
    overscan: 8,
    initialRect: { width: 292, height: 480 },
    rangeExtractor: keepStop,
  });

  const pendingFocus = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!pendingFocus.current) return;
    const element = scrollRef.current?.querySelector<HTMLElement>(`[data-side-row="${pendingFocus.current}"]`);
    if (!element) return;
    pendingFocus.current = null;
    element.focus();
  });

  const moveTo = (index: number) => {
    const row = rows[Math.max(0, Math.min(rows.length - 1, index))];
    if (!row) return;
    pendingFocus.current = row.key;
    setFocused(row.key);
    virtualizer.scrollToIndex(rows.indexOf(row));
    scrollRef.current?.querySelector<HTMLElement>(`[data-side-row="${row.key}"]`)?.focus();
  };

  /** The move of a project one place up or down, or null at the end of the list. */
  const step = (id: string, by: -1 | 1) => {
    const over = movable[movable.indexOf(id) + by];
    if (!movable.includes(id) || !over) return null;
    return () => {
      // The row may change place in the page: put the focus back on it.
      pendingFocus.current = id;
      setFocused(id);
      order.move(movable, id, over);
    };
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const key = (event.target as HTMLElement).closest<HTMLElement>("[data-side-row]")?.dataset.sideRow;
    const index = rows.findIndex((row) => row.key === key);
    const row = rows[index];
    if (!row || event.metaKey || event.ctrlKey) return;
    if (event.altKey) {
      if (row.kind !== "project" || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
      step(row.key, event.key === "ArrowUp" ? -1 : 1)?.();
      event.preventDefault();
      return;
    }
    if (event.key === "ArrowDown") moveTo(index + 1);
    else if (event.key === "ArrowUp") moveTo(index - 1);
    else if (event.key === "Home") moveTo(0);
    else if (event.key === "End") moveTo(rows.length - 1);
    else if (event.key === "ArrowLeft") {
      if (row.kind === "project") setFolded(row.key, true);
      else moveTo(rows.findIndex((other) => other.kind === "project" && other.key === row.projectKey));
    } else if (event.key === "ArrowRight" && row.kind === "project") {
      if (row.folded) setFolded(row.key, false);
      else moveTo(index + 1);
    } else return;
    event.preventDefault();
  };

  const loading = plan.loading && plan.cards.length === 0;

  return (
    <section
      aria-label={t(($) => $.side.projects)}
      // The two lists share the height: the one that fits is shown whole.
      className="flex max-h-max min-h-0 shrink basis-0 flex-col"
      style={{ flexGrow: "var(--side-projects-grow, 1)" }}
    >
      <div className="flex h-8 shrink-0 items-center gap-1">
        <button
          type="button"
          aria-expanded={!closed}
          onClick={() => setFolded(SECTION, !closed)}
          className={cn("flex h-7 min-w-0 flex-1 items-center gap-1 rounded-md px-2 text-left text-caption font-semibold text-muted-foreground hover:text-foreground", SIDE_FOCUS)}
        >
          <span className="truncate">{t(($) => $.side.projects)}</span>
          <ChevronRight aria-hidden className={cn("size-3.5 transition-transform motion-reduce:transition-none", !closed && "rotate-90")} />
        </button>
        {!guest && (
          <button
            type="button"
            aria-label={tWindow(($) => $.side.new_project)}
            title={tWindow(($) => $.side.new_project)}
            onClick={() => useModalStore.getState().open("create-project")}
            className={SIDE_ICON_BUTTON}
          >
            <Plus aria-hidden className="size-4" />
          </button>
        )}
      </div>
      <IssueContextMenuProvider>
        <div ref={listRef} onKeyDown={onKeyDown} {...hold} className="relative min-h-0 overflow-y-auto">
          <div>
            {plan.failed ? (
              <div role="alert" className="px-2 py-3 text-caption text-muted-foreground">
                {t(($) => $.side.failed)}
                <button type="button" onClick={plan.retry} className={cn("ml-2 rounded-sm font-medium text-foreground underline", SIDE_FOCUS)}>
                  {t(($) => $.side.retry)}
                </button>
              </div>
            ) : loading ? (
              <div aria-busy className="flex flex-col gap-2 px-2 py-2">
                {[0, 1, 2, 3, 4].map((i) => (
                  <Skeleton key={i} className="h-5 w-full" />
                ))}
              </div>
            ) : closed ? null : rows.length === 0 ? (
              <p className="px-2 py-2 text-caption text-muted-foreground">{tWindow(($) => $.side.no_project)}</p>
            ) : (
              <SideDrag ids={movable} onDrag={setDragged} onMove={(id, over) => order.move(movable, id, over)}>
                <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
                  {virtualizer.getVirtualItems().map((item) => {
                    const row = rows[item.index]!;
                    return (
                      <div
                        key={item.key}
                        data-line
                        className={cn("absolute top-0 left-0 w-full", row.kind === "task" && "pl-4")}
                        style={{ height: item.size, transform: `translateY(${item.start}px)` }}
                      >
                        {row.kind === "project" ? (
                          <ProjectRow
                            row={row}
                            guest={guest}
                            movable={order.members.has(row.key)}
                            onStep={{ up: step(row.key, -1), down: step(row.key, 1) }}
                            chatId={chats?.get(row.key)}
                            tabIndex={row.key === stop ? 0 : -1}
                            onFocus={() => setFocused(row.key)}
                            onToggle={() => setFolded(row.key, !row.folded)}
                          />
                        ) : (
                          <div className="h-full border-l border-border pl-2">
                            <TaskRow
                              card={row.card}
                              project={projectTitles.get(row.projectKey) ?? null}
                              current={isCurrent(row.card)}
                              tabIndex={row.key === stop ? 0 : -1}
                              onFocus={setFocused}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </SideDrag>
            )}
            {looseTools > 0 && (
              <button
                type="button"
                data-line
                onClick={() => host!.open({ kind: "this-mac" })}
                className={cn("mt-1 flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-body text-foreground hover:bg-surface-hover", SIDE_FOCUS)}
              >
                <Monitor aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{thisMachine}</span>
                <span className="shrink-0 text-caption text-faint-foreground tabular-nums">{looseTools}</span>
              </button>
            )}
          </div>
        </div>
      </IssueContextMenuProvider>
      {/* Out of what scrolls: this way out is never cut. */}
      <AppLink
        href={paths.projects()}
        className={cn("flex h-7 shrink-0 items-center rounded-md px-2 text-caption text-muted-foreground hover:bg-surface-hover hover:text-foreground", SIDE_FOCUS)}
      >
        {t(($) => $.side.all_projects)}
        {/* Fewer may be in view than there are. */}
        {order.projects.length > 0 && <span className="whitespace-pre tabular-nums">{` ${order.projects.length}`}</span>}
      </AppLink>
    </section>
  );
}
