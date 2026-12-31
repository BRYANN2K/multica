"use client";

import { useCallback, useMemo, useRef } from "react";
import { arrayMove } from "@dnd-kit/sortable";
import { useAuthStore } from "@multica/core/auth";
import { DEFAULT_V1_SIDEBAR_PREFS, resolveV1SidebarProjects, useV1SidebarPrefs } from "@multica/core/navigation";
import { useWorkspacePaths } from "@multica/core/paths";
import { openCreateIssueWithPreference } from "@multica/core/issues/stores/create-mode-store";
import { useModalStore } from "@multica/core/modals";
import type { Project } from "@multica/core/types";
import { DropdownMenuItem, DropdownMenuSeparator } from "@multica/ui/components/ui/dropdown-menu";
import { ArrowDown, ArrowUp, Folder, FolderOpen, MessageCircle, MoreHorizontal, Plus, Settings } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useRowMenu } from "../common/point-menu";
import { useT } from "../i18n";
import { CollectionRowContext } from "../layout/collection-list/row-context";
import { useV1SidebarEdits } from "../layout/use-v1-sidebar-edits";
import { AppLink, useNavigation } from "../navigation";
import { ProjectMenu } from "../projects/components/project-row-actions";
import { useSideSortable } from "./side-drag";
import { SIDE_CHOSEN, SIDE_FOCUS } from "./side-styles";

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

export interface SideProjectRow {
  /** The project's id, or `NO_PROJECT`. */
  key: string;
  project: Project | null;
  folded: boolean;
  /** Has tasks to show under it, so it can fold. */
  foldable: boolean;
  /** How many wait for the person; undefined while that is not known. */
  waiting: number | undefined;
}

/**
 * One project: its name, and how many wait for the person. The name opens the
 * factory on it; the rest is behind "⋯" and the right click.
 */
export function ProjectRow({
  row,
  guest,
  movable,
  onStep,
  chatId,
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
  /** The project's own discussion, when it has one. */
  chatId: string | undefined;
  tabIndex: number;
  onFocus: () => void;
  onToggle: () => void;
}) {
  const { t } = useT("window");
  const { t: tPilot } = useT("pilot");
  const { t: tProjects } = useT("projects");
  const { t: tSettings } = useT("settings");
  const paths = useWorkspacePaths();
  const { pathname, searchParams, push } = useNavigation();
  const rowMenu = useRowMenu();
  const { props, isDragging, line } = useSideSortable(row.key, movable);
  const nameRef = useRef<HTMLElement | null>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const openedByButton = useRef(false);
  const { project, waiting } = row;
  const name = project?.title ?? tPilot(($) => $.side.no_project);
  const FolderIcon = row.folded || !row.foldable ? Folder : FolderOpen;
  const hasMenu = !guest && !!project;
  const waitingLabel = waiting ? t(($) => $.side.wait_for_you, { count: waiting }) : undefined;
  const current =
    !!project &&
    (pathname === paths.projectDetail(project.id) || (pathname === paths.factory() && searchParams.get("project") === project.id));
  const named = cn("flex h-8 min-w-0 flex-1 items-center rounded-md px-2 text-left", SIDE_FOCUS);
  const shared = {
    "data-side-row": row.key,
    tabIndex,
    onFocus,
    "aria-expanded": row.foldable ? !row.folded : undefined,
    "aria-keyshortcuts": movable ? "Alt+ArrowUp Alt+ArrowDown" : undefined,
  };
  const title = <span className="min-w-0 flex-1 truncate text-body font-medium text-foreground">{name}</span>;

  return (
    <div
      {...props}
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
      {line}
      <div className={cn("flex h-8 min-w-0 flex-1 items-center rounded-md hover:bg-surface-hover", current && SIDE_CHOSEN)}>
        {row.foldable ? (
          // The keyboard folds with the left and right arrows on the name.
          <button
            type="button"
            tabIndex={-1}
            aria-label={t(($) => (row.folded ? $.side.unfold : $.side.fold), { name })}
            onClick={onToggle}
            className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground", SIDE_FOCUS)}
          >
            <FolderIcon aria-hidden className="size-4" />
          </button>
        ) : (
          <span className="flex w-8 shrink-0 justify-center text-muted-foreground">
            <FolderIcon aria-hidden className="size-4" />
          </span>
        )}
        {project ? (
          <AppLink
            {...shared}
            ref={(node: HTMLAnchorElement | null) => void (nameRef.current = node)}
            href={`${paths.factory()}?project=${encodeURIComponent(project.id)}`}
            aria-current={current ? "page" : undefined}
            title={name}
            className={cn(named, "pl-0")}
          >
            {title}
          </AppLink>
        ) : (
          <button {...shared} ref={(node) => void (nameRef.current = node)} type="button" onClick={onToggle} className={cn(named, "pl-0")}>
            {title}
          </button>
        )}
        {/* The count and "⋯" share one place: one takes it from the other, nothing moves. */}
        <span title={waitingLabel} className="grid min-w-7 shrink-0 items-center justify-items-end *:col-start-1 *:row-start-1 [@media(hover:none)]:flex">
          {waitingLabel && (
            <span
              role="img"
              aria-label={waitingLabel}
              className={cn(
                "pointer-events-none mr-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-warning/15 px-1 text-caption leading-none text-warning tabular-nums",
                hasMenu && "[@media(hover:hover)]:group-focus-within/project:opacity-0 [@media(hover:hover)]:group-hover/project:opacity-0",
                rowMenu.menu.open && "[@media(hover:hover)]:opacity-0",
              )}
            >
              {waiting! > 99 ? "99+" : waiting}
            </span>
          )}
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
              className={cn(
                "flex size-7 items-center justify-center rounded-md text-muted-foreground opacity-0 hover:text-foreground group-focus-within/project:opacity-100 group-hover/project:opacity-100 [@media(hover:none)]:opacity-100",
                rowMenu.menu.open && "opacity-100",
                SIDE_FOCUS,
              )}
            >
              <MoreHorizontal aria-hidden className="size-4" />
            </button>
          )}
        </span>
      </div>
      {hasMenu && rowMenu.menu.point && (
        // React bubbles events from the portaled menu and its dialogs through the
        // draggable row. Keep text selection and right-clicks inside the popup.
        <div className="contents" onPointerDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}>
          <CollectionRowContext.Provider value={rowMenu}>
            <ProjectMenu
              project={project}
              // Its settings lead the menu.
              inSettings
              triggerHidden
              // The menu has no trigger to give the focus back to. A dialog it opened keeps it.
              finalFocus={() => {
                const active = document.activeElement;
                if (!active || active === document.body || active.closest("[role=menu]")) {
                  (openedByButton.current ? moreRef : nameRef).current?.focus();
                }
                return false;
              }}
              leading={
                <>
                  <DropdownMenuItem onClick={() => useModalStore.getState().open("project-settings", { project_id: project.id })}>
                    <Settings />
                    {t(($) => $.side.project_settings)}
                  </DropdownMenuItem>
                  {!project.archived_at && (
                    <DropdownMenuItem onClick={() => openCreateIssueWithPreference({ project_id: project.id, source: "side" })}>
                      <Plus />
                      {t(($) => $.side.new_task_here)}
                    </DropdownMenuItem>
                  )}
                  {chatId && (
                    <DropdownMenuItem onClick={() => push(paths.chatSession(chatId))}>
                      <MessageCircle />
                      {t(($) => $.side.project_chat)}
                    </DropdownMenuItem>
                  )}
                </>
              }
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
          </CollectionRowContext.Provider>
        </div>
      )}
    </div>
  );
}
