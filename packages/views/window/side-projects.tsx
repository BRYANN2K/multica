"use client";

import { useCallback, useMemo, useRef } from "react";
import { closestCenter, DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, useSortable } from "@dnd-kit/sortable";
import { useAuthStore } from "@multica/core/auth";
import { DEFAULT_V1_SIDEBAR_PREFS, resolveV1SidebarProjects, useV1SidebarPrefs } from "@multica/core/navigation";
import { useWorkspacePaths } from "@multica/core/paths";
import type { Project } from "@multica/core/types";
import { DropdownMenuItem, DropdownMenuSeparator } from "@multica/ui/components/ui/dropdown-menu";
import { ArrowDown, ArrowUp, ChevronRight, Folder, FolderOpen, MoreHorizontal } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useRowMenu } from "../common/point-menu";
import { useT } from "../i18n";
import { SidebarProjectMenu } from "../layout/sidebar-project-menu";
import { useDragClickGuard } from "../layout/use-drag-click-guard";
import { useV1SidebarEdits } from "../layout/use-v1-sidebar-edits";
import { AppLink } from "../navigation";
import type { SideProjectRow } from "./side-model";
import { SIDE_FOCUS } from "./side-styles";

/**
 * Projects as today's sidebar orders them: its own first, in the saved order,
 * then the others. Only its own can be moved, so that moving one never adds another.
 */
export function useProjectOrder(wsId: string, guest: boolean, projects: readonly Project[]) {
  const userId = useAuthStore((s) => s.user?.id);
  const { loaded, projectOrder, addedProjectIds, removedProjectIds } = useV1SidebarPrefs(wsId, {
    enabled: !guest,
    projects: !guest,
  });
  const { reorderProjects } = useV1SidebarEdits(wsId, { projects: !guest });
  const ordered = useMemo(() => {
    const own =
      guest || !loaded
        ? []
        : resolveV1SidebarProjects({
            projects,
            activeProjectId: null,
            userId,
            prefs: { ...DEFAULT_V1_SIDEBAR_PREFS, projectsInitialized: true, projectOrder, addedProjectIds, removedProjectIds },
          }).visible.map((entry) => entry.project);
    const members = new Set(own.map((project) => project.id));
    return { projects: [...own, ...projects.filter((project) => !members.has(project.id))], members };
  }, [projects, guest, loaded, userId, projectOrder, addedProjectIds, removedProjectIds]);

  /** Puts `id` where `over` is, among the ones on screen. */
  const move = useCallback(
    (shown: readonly string[], id: string, over: string) => {
      const from = shown.indexOf(id);
      const to = shown.indexOf(over);
      if (from >= 0 && to >= 0 && from !== to) void reorderProjects(arrayMove([...shown], from, to));
    },
    [reorderProjects],
  );
  return { ...ordered, move };
}

/** Drag of the project headers. The rows stay put and a line shows where the project lands. */
export function ProjectDrag({
  ids,
  onDrag,
  onMove,
  children,
}: {
  ids: string[];
  /** The project being dragged, so the list keeps its row mounted. */
  onDrag: (id: string | null) => void;
  onMove: (id: string, over: string) => void;
  children: React.ReactNode;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const { arm, release } = useDragClickGuard();
  const end = () => {
    release();
    document.documentElement.removeAttribute("data-dnd-dragging");
    onDrag(null);
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={({ active }) => {
        arm();
        document.documentElement.setAttribute("data-dnd-dragging", "true");
        onDrag(String(active.id));
      }}
      onDragEnd={({ active, over }: DragEndEvent) => {
        end();
        if (over) onMove(String(active.id), String(over.id));
      }}
      onDragCancel={end}
    >
      <SortableContext items={ids} strategy={() => null}>
        {children}
      </SortableContext>
    </DndContext>
  );
}

export function ProjectRow({
  row,
  guest,
  movable,
  onStep,
  tabIndex,
  onFocus,
  onToggle,
}: {
  row: SideProjectRow;
  guest: boolean;
  /** One of the sidebar's own projects. */
  movable: boolean;
  /** Moves it one place; null when there is nowhere to go that way. */
  onStep: { up: (() => void) | null; down: (() => void) | null };
  tabIndex: number;
  onFocus: () => void;
  onToggle: () => void;
}) {
  const { t } = useT("pilot");
  const { t: tProjects } = useT("projects");
  const { t: tSettings } = useT("settings");
  const paths = useWorkspacePaths();
  const rowMenu = useRowMenu();
  const { setNodeRef, listeners, isDragging, isOver, activeIndex, index } = useSortable({
    id: row.key,
    disabled: !movable,
  });
  const nameRef = useRef<HTMLButtonElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const openedByButton = useRef(false);
  const { project } = row;
  const name = project?.title ?? t(($) => $.side.no_project);
  const FolderIcon = row.folded ? Folder : FolderOpen;
  const hasMenu = !guest && !!project;
  const reveal = cn(
    "flex h-8 w-0 shrink-0 items-center justify-center overflow-hidden rounded-md text-muted-foreground opacity-0 hover:bg-surface-hover hover:text-foreground",
    "group-hover/project:w-7 group-hover/project:opacity-100 group-focus-within/project:w-7 group-focus-within/project:opacity-100",
    rowMenu.menu.open && "w-7 opacity-100",
    SIDE_FOCUS,
  );

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      onContextMenu={
        hasMenu
          ? (event) => {
              openedByButton.current = false;
              rowMenu.openAtPointer(event);
            }
          : undefined
      }
      className={cn("group/project relative flex h-full items-end", isDragging && "opacity-40")}
    >
      {isOver && !isDragging && (
        <span
          aria-hidden
          className={cn("pointer-events-none absolute inset-x-2 h-0.5 rounded-full bg-primary", activeIndex > index ? "top-1" : "bottom-0")}
        />
      )}
      <button
        ref={nameRef}
        type="button"
        data-side-row={row.key}
        tabIndex={tabIndex}
        onFocus={onFocus}
        onClick={onToggle}
        aria-expanded={!row.folded}
        aria-keyshortcuts={movable ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
        className={cn("flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left hover:bg-surface-hover", SIDE_FOCUS)}
      >
        <FolderIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-body font-medium text-foreground">{name}</span>
        <span className="shrink-0 text-caption text-faint-foreground">
          {row.working > 0 ? t(($) => $.side.working, { count: row.working }) : t(($) => $.side.at_rest)}
        </span>
      </button>
      {hasMenu && (
        <button
          ref={moreRef}
          type="button"
          tabIndex={tabIndex}
          aria-haspopup="menu"
          aria-expanded={rowMenu.menu.open}
          aria-label={tProjects(($) => $.resources.row_menu, { name })}
          onClick={() => {
            openedByButton.current = true;
            const at = moreRef.current!.getBoundingClientRect();
            rowMenu.setMenu({ open: true, point: { x: at.left, y: at.bottom } });
          }}
          className={reveal}
        >
          <MoreHorizontal aria-hidden className="size-4" />
        </button>
      )}
      {project && (
        <AppLink
          href={paths.projectDetail(project.id)}
          tabIndex={tabIndex}
          aria-label={t(($) => $.side.open_project, { name })}
          className={reveal}
        >
          <ChevronRight aria-hidden className="size-4" />
        </AppLink>
      )}
      {hasMenu && (
        <SidebarProjectMenu
          project={project}
          rowMenu={rowMenu}
          // The menu has no trigger to give the focus back to. A dialog it opened keeps it.
          finalFocus={() => {
            const active = document.activeElement;
            if (!active || active === document.body || active.closest("[role=menu]")) {
              (openedByButton.current ? moreRef : nameRef).current?.focus();
            }
            return false;
          }}
          trailing={
            movable && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled={!onStep.up} onClick={() => onStep.up?.()}>
                  <ArrowUp />
                  {tSettings(($) => $.issue_statuses.actions.move_up)}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={!onStep.down} onClick={() => onStep.down?.()}>
                  <ArrowDown />
                  {tSettings(($) => $.issue_statuses.actions.move_down)}
                </DropdownMenuItem>
              </>
            )
          }
        />
      )}
    </div>
  );
}
