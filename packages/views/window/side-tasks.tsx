"use client";

import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import { useAuthStore } from "@multica/core/auth";
import { useSearchStore } from "@multica/core/command-bar";
import { readCriteria } from "@multica/core/issues/criteria";
import { issueDetailOptions, issueTimelineOptions } from "@multica/core/issues/queries";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { usePlanStore } from "@multica/core/projects/plan-store";
import { withoutStart } from "@multica/core/projects/plan";
import { useShortcut } from "@multica/core/shortcuts";
import { useV1SidebarPrefs } from "@multica/core/navigation";
import { useSideListStore } from "@multica/core/window";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { Search } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../common/actor-avatar";
import { ShortcutKeycaps } from "../common/shortcut-keycaps";
import { useT } from "../i18n";
import { IssueActionsContextMenu, IssueContextMenuProvider } from "../issues/actions";
import { PinnedSection, usePanelPins } from "../layout/panels/pinned-section";
import { AppLink, useNavigation } from "../navigation";
import type { Plan } from "../projects/components/plan/use-plan";
import {
  SIDE_FILTERS,
  sideCounts,
  sideRows,
  sideState,
  whoWorks,
  type SideFilter,
  type SideTaskRow,
} from "./side-model";
import { ProjectDrag, ProjectRow, useProjectOrder } from "./side-projects";
import { SIDE_CHOSEN, SIDE_FOCUS } from "./side-styles";
import { TaskMark } from "./task-mark";
import { useWindowHost } from "./window-host";

const TASK_HEIGHT = 29;
const PROJECT_HEIGHT = 38;
const CRITERIA_STALE_MS = 5 * 60_000;
/** The segment after `/issues/` of the page on screen. */
function issueOnPath(pathname: string, base: string): string | null {
  if (!pathname.startsWith(`${base}/`)) return null;
  const segment = pathname.slice(base.length + 1).split("/")[0];
  return segment ? decodeURIComponent(segment) : null;
}

/** Memoised: the list renders at each scroll step, a mounted row has nothing new to show then. */
const TaskRow = memo(function TaskRow({
  row,
  project,
  current,
  tabIndex,
  onFocus,
}: {
  row: SideTaskRow;
  project: string | null;
  current: boolean;
  tabIndex: number;
  onFocus: (key: string) => void;
}) {
  const { t } = useT("pilot");
  const paths = useWorkspacePaths();
  const { card } = row;
  const state = sideState(card);
  const words = usePlanStore((s) => s.settings.verdictTable);
  // Only the rows on screen are mounted, so only they read their history.
  const { data: timeline } = useQuery({
    ...issueTimelineOptions(card.issue.id),
    enabled: state !== "backlog",
    staleTime: CRITERIA_STALE_MS,
    refetchOnWindowFocus: false,
  });
  const held = timeline ? readCriteria(timeline, words)?.result : null;
  const who = whoWorks(card);
  const title = withoutStart(card.issue.title, project);

  return (
    <IssueActionsContextMenu issue={card.issue}>
      <AppLink
        href={paths.issueDetail(issueRouteRef(card.issue))}
        data-side-row={row.key}
        tabIndex={tabIndex}
        onFocus={() => onFocus(row.key)}
        aria-current={current ? "page" : undefined}
        title={card.issue.title}
        className={cn(
          "flex h-full items-center gap-2 rounded-md px-2 text-body transition-colors duration-100 motion-reduce:transition-none hover:bg-surface-hover",
          SIDE_FOCUS,
          current && SIDE_CHOSEN,
        )}
      >
        <TaskMark
          state={state}
          held={held ? held.met / Math.max(1, held.total) : 0}
          label={t(($) => $.side.state[state])}
        />
        <span className={cn("min-w-0 flex-1 truncate", state === "backlog" || state === "queued" ? "text-muted-foreground" : "text-foreground")}>
          {title}
        </span>
        {who && <ActorAvatar actorType={who.type} actorId={who.id} size="sm" />}
        {held && (
          <span
            aria-label={t(($) => $.side.criteria, { met: held.met, total: held.total })}
            className={cn("min-w-7 text-right text-caption tabular-nums", state === "waiting" ? "text-warning" : "text-faint-foreground")}
          >
            <span aria-hidden>{`${held.met}/${held.total}`}</span>
          </span>
        )}
      </AppLink>
    </IssueActionsContextMenu>
  );
});

/** The open tasks of the workspace by project, for the modes about tasks. */
export function SideTasks({ wsId, plan, guest }: { wsId: string; plan: Plan; guest: boolean }) {
  const { t } = useT("pilot");
  const paths = useWorkspacePaths();
  const { pathname } = useNavigation();
  const host = useWindowHost();
  const userId = useAuthStore((s) => s.user?.id);
  const searchShortcut = useShortcut("openSearch");
  const folded = useSideListStore((s) => s.folded);
  const setFolded = useSideListStore((s) => s.setFolded);
  const [filter, setFilter] = useState<SideFilter>("all");

  const order = useProjectOrder(wsId, guest, plan.projects);
  const rows = useMemo(() => sideRows(plan.cards, order.projects, filter, folded), [plan.cards, order.projects, filter, folded]);
  // The headers that can be moved, as they read on screen.
  const movable = useMemo(
    () => rows.filter((row) => row.kind === "project" && order.members.has(row.key)).map((row) => row.key),
    [rows, order.members],
  );
  const [dragged, setDragged] = useState<string | null>(null);
  const prefs = useV1SidebarPrefs(wsId, { enabled: !guest });
  const counts = useMemo(() => sideCounts(plan.cards), [plan.cards]);
  const projectTitles = useMemo(() => new Map(plan.projects.map((p) => [p.id, p.title])), [plan.projects]);

  // The task on screen: what the window shows, else what the address names.
  const onScreen = host?.place.kind === "issue" ? host.place.id : issueOnPath(pathname, paths.issues());
  const isCurrent = (row: SideTaskRow) => !!onScreen && (row.card.issue.id === onScreen || row.card.issue.identifier === onScreen);
  const { data: openIssue } = useQuery({ ...issueDetailOptions(wsId, onScreen ?? ""), enabled: false });
  const pins = usePanelPins(wsId, userId, pathname, openIssue?.id ?? onScreen);

  const [focused, setFocused] = useState<string | null>(null);
  const currentRow = rows.find((row) => row.kind === "task" && isCurrent(row));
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
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => (rows[index]?.kind === "project" ? PROJECT_HEIGHT : TASK_HEIGHT),
    getItemKey: (index) => `${rows[index]!.kind}:${rows[index]!.key}`,
    overscan: 8,
    initialRect: { width: 292, height: 720 },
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

  return (
    <IssueContextMenuProvider>
      <div className="flex shrink-0 pb-1">
        <button
          type="button"
          onClick={() => useSearchStore.getState().setOpen(true)}
          className={cn("flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left text-body text-muted-foreground hover:bg-surface-hover", SIDE_FOCUS)}
        >
          <Search aria-hidden className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{t(($) => $.side.find)}</span>
          {searchShortcut && <ShortcutKeycaps shortcut={searchShortcut} decorative />}
        </button>
      </div>
      <div role="group" aria-label={t(($) => $.side.filters)} className="flex shrink-0 flex-wrap items-center gap-1 pb-1">
        {SIDE_FILTERS.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
            className={cn(
              "rounded-md px-2 py-1 text-caption hover:bg-surface-hover",
              SIDE_FOCUS,
              filter === value ? SIDE_CHOSEN : "text-muted-foreground",
            )}
          >
            {t(($) => $.side.filter[value])}
            {value !== "all" && <span className="ml-1 tabular-nums">{counts[value]}</span>}
          </button>
        ))}
      </div>
      <div ref={scrollRef} onKeyDown={onKeyDown} className="min-h-0 flex-1 overflow-y-auto">
        {plan.failed ? (
          <div role="alert" className="px-2 py-3 text-caption text-muted-foreground">
            {t(($) => $.side.failed)}
            <button type="button" onClick={plan.retry} className={cn("ml-2 rounded-sm font-medium text-foreground underline", SIDE_FOCUS)}>
              {t(($) => $.side.retry)}
            </button>
          </div>
        ) : plan.loading && plan.cards.length === 0 ? (
          <div aria-busy className="flex flex-col gap-2 px-2 py-2">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-5 w-full" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <p className="px-2 py-3 text-caption text-muted-foreground">
            {filter === "all" ? t(($) => $.side.empty) : t(($) => $.side.empty_filter)}
          </p>
        ) : (
          <ProjectDrag ids={movable} onDrag={setDragged} onMove={(id, over) => order.move(movable, id, over)}>
            <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
              {virtualizer.getVirtualItems().map((item) => {
                const row = rows[item.index]!;
                return (
                  <div
                    key={item.key}
                    className={cn("absolute top-0 left-0 w-full", row.kind === "task" && "pl-4")}
                    style={{ height: item.size, transform: `translateY(${item.start}px)` }}
                  >
                    {row.kind === "project" ? (
                      <ProjectRow
                        row={row}
                        guest={guest}
                        movable={order.members.has(row.key)}
                        onStep={{ up: step(row.key, -1), down: step(row.key, 1) }}
                        tabIndex={row.key === stop ? 0 : -1}
                        onFocus={() => setFocused(row.key)}
                        onToggle={() => setFolded(row.key, !row.folded)}
                      />
                    ) : (
                      <div className="h-full border-l border-border pl-2">
                        <TaskRow
                          row={row}
                          project={projectTitles.get(row.projectKey) ?? null}
                          current={isCurrent(row)}
                          tabIndex={row.key === stop ? 0 : -1}
                          onFocus={setFocused}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </ProjectDrag>
        )}
        <AppLink
          href={paths.projects()}
          className={cn("mt-1 flex h-8 items-center rounded-md px-2 text-caption text-muted-foreground hover:bg-surface-hover hover:text-foreground", SIDE_FOCUS)}
        >
          {t(($) => $.side.all_projects)}
        </AppLink>
        {!guest && !prefs.hiddenSections.includes("pinned") && pins.visible.length > 0 && <PinnedSection pins={pins} wsId={wsId} variant="v1" />}
      </div>
    </IssueContextMenuProvider>
  );
}
