"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import { toast } from "sonner";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueDetailOptions } from "@multica/core/issues/queries";
import { Button } from "@multica/ui/components/ui/button";
import { CircleAlert, Plus } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../../common/actor-avatar";
import { openPrepareVersion } from "../../delivery/open";
import { useVersionStudio } from "../../delivery/version/version-facts";
import { useT } from "../../i18n";
import { IssueContextMenuProvider } from "../../issues/actions";
import { useOpenIssueContextMenu } from "../../issues/actions/issue-actions-context-menu";
import { arrowTarget, wheelSideways } from "./scroll";
import type { FrameHolder } from "./step-bar";
import { useStudioStrip } from "./use-studio-strip";

export interface StripTask {
  id: string;
  identifier: string;
  title: string;
  stepName: string;
  /** Where its step stands among the studio's; -1 when it is on none of them. */
  step: number;
  holder: FrameHolder | null;
  failed: boolean;
  /** An agent is at work on it. */
  working: boolean;
}

/** A clip's width and the room between two, in pixels. */
const CLIP = 198;
const GAP = 8;
const PADDING = 10;

const STRIP = "flex h-21 w-full min-w-0 shrink-0 border-t border-border bg-background/90";

export interface TaskStripViewProps {
  studio: string;
  /** In the order shown. */
  tasks: readonly StripTask[];
  /** Steps of the studio, for the progress of each task. */
  stepCount: number;
  selectedId: string | null;
  onSelect: (taskId: string, identifier: string) => void;
  /** The selected task picked again. */
  onReselect: (taskId: string) => void;
  onContextMenu?: (task: StripTask, event: MouseEvent<HTMLButtonElement>) => void;
  /** One more thing to start here, after the last clip. */
  start?: { label: string; onSelect: () => void } | null;
  /** The studio's color. */
  color?: string;
  className?: string;
}

/** The open tasks of one studio as clips in one row, drawn only where on screen. */
export function TaskStripView({
  studio,
  tasks,
  stepCount,
  selectedId,
  onSelect,
  onReselect,
  onContextMenu,
  start,
  color,
  className,
}: TaskStripViewProps) {
  const { t } = useT("factory");
  const row = useRef<HTMLDivElement>(null);
  const selected = tasks.findIndex((task) => task.id === selectedId);
  // One tab stop: the task the arrows reached, else the selected one.
  const [focused, setFocused] = useState<string | null>(null);
  const reached = tasks.findIndex((task) => task.id === focused);
  const tabbed = reached >= 0 ? reached : Math.max(0, selected);
  const forYou = tasks.filter((task) => task.holder?.you).length;

  const virtual = useVirtualizer({
    count: tasks.length,
    horizontal: true,
    getScrollElement: () => row.current,
    estimateSize: () => CLIP,
    getItemKey: (index) => tasks[index]!.id,
    gap: GAP,
    paddingStart: PADDING,
    paddingEnd: PADDING,
    overscan: 4,
    initialRect: { width: 1440, height: 84 },
    // The tab stop and the selection stay mounted when scrolled away.
    rangeExtractor: useCallback(
      (range: Range) =>
        [...new Set([...defaultRangeExtractor(range), tabbed, ...(selected >= 0 ? [selected] : [])])]
          .filter((i) => i < range.count)
          .sort((a, b) => a - b),
      [tabbed, selected],
    ),
  });

  // Keep the selection in the middle, also when its task moves to another step or the window changes size.
  const room = virtual.scrollRect?.width;
  useEffect(() => {
    if (selected >= 0) virtual.scrollToIndex(selected, { align: "center" });
  }, [selectedId, selected, room, virtual]);

  const clip = (id: string) =>
    [...(row.current?.querySelectorAll<HTMLElement>("[data-clip]") ?? [])].find((el) => el.dataset.clip === id);
  // A task that moves takes its place in the page with it; so does the focus.
  const held = useRef<string | null>(null);
  const order = tasks.map((task) => task.id).join();
  useLayoutEffect(() => {
    if (held.current && document.activeElement === document.body) clip(held.current)?.focus({ preventScroll: true });
  }, [order]);

  const focusAt = (index: number) => {
    const task = tasks[index];
    if (!task) return;
    held.current = task.id;
    setFocused(task.id);
    virtual.scrollToIndex(index);
    requestAnimationFrame(() => clip(task.id)?.focus({ preventScroll: true }));
  };

  return (
    <div data-slot="task-strip" className={cn(STRIP, className)} style={{ "--clip-color": color ?? "var(--brand)" } as CSSProperties}>
      <div className="flex w-23 shrink-0 flex-col justify-center gap-0.5 border-r border-border px-3 text-caption text-muted-foreground">
        <b className="font-semibold whitespace-nowrap text-foreground">{t(($) => $.strip.count, { count: tasks.length })}</b>
        {forYou > 0 ? (
          <span className="text-warning">{t(($) => $.strip.for_you, { count: forYou })}</span>
        ) : (
          <span className="truncate">{studio}</span>
        )}
      </div>
      <div ref={row} onWheel={wheelSideways} className="flex min-w-0 flex-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none]">
        <div
          role="listbox"
          aria-orientation="horizontal"
          aria-label={t(($) => $.strip.label, { studio })}
          className="relative h-full shrink-0"
          style={{ width: virtual.getTotalSize() }}
          onKeyDown={(event) => {
            const id = (event.target as HTMLElement).dataset.clip;
            const next = arrowTarget(event, tasks.findIndex((task) => task.id === id), tasks.length);
            if (next === null) return;
            event.preventDefault();
            focusAt(next);
          }}
          onBlur={(event) => {
            // A node that moves blurs to nowhere; leaving the row names where to.
            if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) held.current = null;
          }}
        >
          {virtual.getVirtualItems().map((item) => {
            const task = tasks[item.index]!;
            const on = task.id === selectedId;
            const name = [
              task.identifier,
              task.title,
              task.stepName,
              task.holder?.you
                ? t(($) => $.bar.waits_you)
                : task.holder
                  ? t(($) => $.bar.held_by, { name: task.holder!.name })
                  : "",
              task.failed ? t(($) => $.bar.state.failed) : "",
              task.step >= 0 ? t(($) => $.strip.progress, { at: task.step + 1, total: stepCount }) : "",
            ]
              .filter(Boolean)
              .join(", ");
            return (
              <button
                key={task.id}
                type="button"
                role="option"
                aria-selected={on}
                aria-label={name}
                aria-setsize={tasks.length}
                aria-posinset={item.index + 1}
                data-clip={task.id}
                tabIndex={item.index === tabbed ? 0 : -1}
                onFocus={() => {
                  held.current = task.id;
                  setFocused(task.id);
                }}
                onClick={() => (on ? onReselect(task.id) : onSelect(task.id, task.identifier))}
                onContextMenu={onContextMenu && ((event) => onContextMenu(task, event))}
                style={{ left: item.start, width: CLIP }}
                className={cn(
                  "absolute top-2.25 bottom-2.5 flex cursor-pointer flex-col gap-0.75 overflow-hidden rounded-lg border bg-card px-2.25 pt-1.75 text-left select-none",
                  "hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-ring",
                  on ? "border-(--clip-color) ring-1 ring-(--clip-color)" : "border-border",
                )}
              >
                <span className="flex h-4 w-full items-center gap-1.5 text-micro text-muted-foreground">
                  <span className="shrink-0 font-mono">{task.identifier}</span>
                  <span className="min-w-0 truncate">{task.stepName}</span>
                  <span className="ml-auto flex shrink-0 items-center gap-1">
                    {task.failed && <CircleAlert aria-hidden data-slot="clip-failed" className="size-3 text-destructive" />}
                    {task.holder?.you ? (
                      <span className="font-semibold text-warning">{t(($) => $.strip.you)}</span>
                    ) : task.holder?.actor ? (
                      <ActorAvatar actorType={task.holder.actor.type} actorId={task.holder.actor.id} size="xs" profileLink={false} />
                    ) : null}
                  </span>
                </span>
                <span className="w-full shrink-0 truncate text-caption leading-4.25 font-medium text-foreground">{task.title}</span>
                <span aria-hidden className="mt-auto mb-1.75 flex w-full gap-0.5">
                  {Array.from({ length: stepCount }, (_, i) => (
                    <i
                      key={i}
                      data-part={i < task.step ? "done" : i === task.step ? "current" : "next"}
                      className={cn(
                        "h-0.75 min-w-0 flex-1 rounded-full",
                        i < task.step ? "bg-(--clip-color)/75" : i === task.step ? "bg-foreground" : "bg-foreground/10",
                      )}
                    />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
        {start && (
          <button
            type="button"
            onClick={start.onSelect}
            style={{ width: CLIP }}
            className="mt-2.25 mr-2.5 mb-2.5 flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-border text-body text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-ring"
          >
            <Plus aria-hidden className="size-4 shrink-0" />
            <span className="truncate">{start.label}</span>
          </button>
        )}
      </div>
    </div>
  );
}

export interface TaskStripProps {
  projectId: string;
  /** The studio's workflow. */
  workflowId: string;
  selectedId: string | null;
  onSelect: (taskId: string, identifier: string) => void;
  onReselect: (taskId: string) => void;
  className?: string;
}

/** The strip of one studio of one project, live, with each task's own menu. */
export function TaskStrip(props: TaskStripProps) {
  return (
    <IssueContextMenuProvider>
      {/* Keyed, so another studio never shows the last one's tasks while it loads. */}
      <LiveStrip key={`${props.projectId}:${props.workflowId}`} {...props} />
    </IssueContextMenuProvider>
  );
}

function LiveStrip({ projectId, workflowId, ...props }: TaskStripProps) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const qc = useQueryClient();
  const openMenu = useOpenIssueContextMenu();
  const strip = useStudioStrip(projectId, workflowId);
  const { canPrepare } = useVersionStudio(projectId, workflowId);
  const { t: delivery } = useT("delivery");

  // The menu is the task's own, which reads the whole issue.
  const onContextMenu = (task: StripTask, event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    const { currentTarget, clientX, clientY } = event;
    qc.ensureQueryData(issueDetailOptions(wsId, task.id)).then(
      (issue) => openMenu(issue, { preventDefault() {}, currentTarget, clientX, clientY } as unknown as MouseEvent),
      () => toast.error(t(($) => $.strip.menu_failed)),
    );
  };

  if (strip.isError)
    return (
      <div role="status" className={cn(STRIP, "items-center gap-3 px-3 text-caption text-muted-foreground", props.className)}>
        {t(($) => $.strip.load_failed)}
        <Button size="xs" variant="outline" onClick={strip.refetch}>
          {t(($) => $.map.retry)}
        </Button>
      </div>
    );
  // The strip keeps its height while it loads, and leaves when nothing is open.
  if (!strip.tasks) return <div aria-hidden className={cn(STRIP, props.className)} />;
  if (strip.tasks.length === 0 && !canPrepare) return null;
  return (
    <TaskStripView
      {...props}
      studio={strip.studio}
      color={strip.color}
      tasks={strip.tasks}
      stepCount={strip.stepCount}
      onContextMenu={onContextMenu}
      start={canPrepare ? { label: delivery(($) => $.version.prepare), onSelect: () => openPrepareVersion(projectId) } : null}
    />
  );
}
