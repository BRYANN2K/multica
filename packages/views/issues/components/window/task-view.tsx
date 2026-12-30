"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../../i18n";
import { SHOW_TAB_EVENT } from "./land-on-comment";
import { SEGMENT_CLASS, type criteriaSegments } from "./facts";

export const TASK_TABS = ["criteria", "activity", "request", "runs"] as const;
export type TaskTab = (typeof TASK_TABS)[number];

/** Height of the pinned tab bar: what a comment landing must stay clear of. */
export const TAB_BAR_HEIGHT = 40;

/** The tab and reading place of each task seen since the app started. */
const kept = new Map<string, { tab: TaskTab | null; places: Partial<Record<TaskTab, number>> }>();

export interface TaskView {
  /** Off, the page is one column as before and nothing here shows. */
  on: boolean;
  tab: TaskTab;
  /** A tab the person picked: its place is put back. */
  select: (tab: TaskTab) => void;
  barRef: RefObject<HTMLDivElement | null>;
}

export function useTaskView({
  on,
  placeKey,
  container,
  linked,
  hasCriteria,
}: {
  on: boolean;
  placeKey: string;
  container: HTMLElement | null;
  /** The page was opened on a comment. */
  linked: boolean;
  hasCriteria: boolean;
}): TaskView {
  const barRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<{ key: string; tab: TaskTab | null }>(() => ({ key: placeKey, tab: kept.get(placeKey)?.tab ?? null }));
  if (state.key !== placeKey) setState({ key: placeKey, tab: kept.get(placeKey)?.tab ?? null });
  const picked = state.key === placeKey ? state.tab : null;
  const tab: TaskTab = picked ?? (linked ? "activity" : hasCriteria ? "criteria" : "request");
  const restore = useRef<number | null>(null);

  const keep = (next: TaskTab) => {
    const entry = kept.get(placeKey) ?? { tab: null, places: {} };
    kept.set(placeKey, entry);
    entry.tab = next;
    return entry;
  };
  /** A tab a jump needs: the jump scrolls by itself. */
  const show = (next: TaskTab) => {
    keep(next);
    setState({ key: placeKey, tab: next });
  };
  const select = (next: TaskTab) => {
    if (next === tab) return;
    const entry = keep(next);
    if (container) {
      entry.places[tab] = container.scrollTop;
      const bar = barRef.current;
      // Never visited: stay above the tabs, or start under the pinned bar.
      const top = bar ? bar.offsetTop : 0;
      restore.current = entry.places[next] ?? Math.min(container.scrollTop, top);
    }
    setState({ key: placeKey, tab: next });
  };

  useLayoutEffect(() => {
    if (container && restore.current !== null) container.scrollTop = restore.current;
    restore.current = null;
  }, [tab, container]);

  const showRef = useRef(show);
  showRef.current = show;
  useEffect(() => {
    if (!on || !container) return;
    const listen = (event: Event) => showRef.current((event as CustomEvent<TaskTab>).detail);
    container.addEventListener(SHOW_TAB_EVENT, listen);
    return () => container.removeEventListener(SHOW_TAB_EVENT, listen);
  }, [on, container]);

  return { on, tab, select, barRef };
}

const Context = createContext<TaskView | null>(null);
export const TaskViewProvider = Context.Provider;

/** Content of one tab. It stays mounted behind the others: drafts and editors keep their state. */
export function TaskPane({ tab, children }: { tab: TaskTab; children: ReactNode }) {
  const view = useContext(Context);
  if (!view?.on) return children;
  return (
    <div data-task-tab={tab} hidden={view.tab !== tab}>
      {children}
    </div>
  );
}

export function TaskTabs({
  view,
  counts,
  criteria,
  unread,
}: {
  view: TaskView;
  counts: Partial<Record<TaskTab, number>>;
  criteria: ReturnType<typeof criteriaSegments>;
  /** Comments came in that were not read yet. */
  unread: boolean;
}) {
  const { t } = useT("tasks");
  const move = (from: TaskTab, by: number, list: HTMLElement) => {
    const next = TASK_TABS[(TASK_TABS.indexOf(from) + by + TASK_TABS.length) % TASK_TABS.length]!;
    view.select(next);
    list.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus();
  };
  return (
    <div
      ref={view.barRef}
      data-find-ignore
      className="sticky top-0 z-20 mt-6 flex items-end gap-4 border-b bg-background"
      style={{ height: TAB_BAR_HEIGHT }}
    >
      <div role="tablist" aria-label={t(($) => $.task.tabs_label)} className="flex h-full min-w-0 gap-4 overflow-x-auto">
        {TASK_TABS.map((tab) => {
          const selected = view.tab === tab;
          const count = counts[tab];
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              data-tab={tab}
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => view.select(tab)}
              onKeyDown={(event) => {
                if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
                event.preventDefault();
                move(tab, event.key === "ArrowRight" ? 1 : -1, event.currentTarget.parentElement!);
              }}
              className={cn(
                "relative flex shrink-0 cursor-pointer items-center gap-2 px-1 text-body text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-ring",
                selected && "font-medium text-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-foreground",
              )}
            >
              {t(($) => $.task.tab[tab])}
              {count !== undefined && count > 0 && <span className="text-caption tabular-nums text-muted-foreground">{count}</span>}
              {tab === "activity" && unread && !selected && (
                <span className="size-1.5 rounded-full bg-brand">
                  <span className="sr-only">{t(($) => $.task.unread)}</span>
                </span>
              )}
            </button>
          );
        })}
      </div>
      {criteria && (
        <div
          role="img"
          aria-label={t(($) => $.board.criteria, { held: criteria.held, total: criteria.segments.length })}
          className="ml-auto hidden h-full max-w-60 flex-1 items-center gap-2 @md:flex"
        >
          <span className="flex min-w-0 flex-1 gap-0.5">
            {criteria.segments.map((segment) => (
              <span key={segment.id} className={cn("h-1 flex-1 rounded-full", SEGMENT_CLASS[segment.state])} />
            ))}
          </span>
          <span className="text-caption tabular-nums text-muted-foreground">
            {criteria.held}/{criteria.segments.length}
          </span>
        </div>
      )}
    </div>
  );
}
