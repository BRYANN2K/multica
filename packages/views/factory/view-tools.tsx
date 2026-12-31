"use client";

/**
 * Filter and Display of the one factory header, and the row under it that says
 * what is filtering. Drawn once into the header's slots: by the issue surface
 * on the board and the list (which knows the counts), by the page itself on
 * the map and the measures.
 */

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { FILTERED_BUILTIN_VIEWS, isFilteredBuiltinViewKey, type FilteredBuiltinViewKey } from "@multica/core/issue-views/builtin-issue-views";
import { isIssueViewModified, isIssueViewUndefined, issueViewDefinitionFromState, issueViewSeedDefinition } from "@multica/core/issue-views/definition";
import { useIssueViewEditStore } from "@multica/core/issue-views/edit-store";
import { useIssueViewRenameStore } from "@multica/core/issue-views/rename-store";
import { issueViewTarget } from "@multica/core/issue-views/view-target";
import { useWorkspaceId } from "@multica/core/hooks";
import { countAdvancedConditions } from "@multica/core/issues/stores/filter-tree";
import { useViewStore, useViewStoreApi } from "@multica/core/issues/stores/view-store-context";
import type { ViewMode } from "@multica/core/issues/stores/view-store";
import { actorKindForViewVariant } from "@multica/core/issues/surface/scope";
import { useWorkspacePaths } from "@multica/core/paths";
import type { CreateIssueViewRequest, IssueView } from "@multica/core/api/schemas";
import { Button } from "@multica/ui/components/ui/button";
import { IconButton } from "@multica/ui/components/common/icon-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { Check, Copy, Filter, Layers, Link2, MoreHorizontal, Pencil, SlidersHorizontal, Trash2, X } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../i18n";
import { ChipSpan, useFilterChips } from "../issues/components/filter-chips-bar";
import { IssueDisplayControls, IssueFilterMenu } from "../issues/components/issues-header";
import { useViewBaseline } from "../issues/surface/view-baseline-context";
import type { IssueSurfaceController } from "../issues/surface/use-issue-surface-controller";
import { BUILTIN_VIEW_ICON, useBuiltinViewLabel } from "../issue-views/builtin-views";
import { DeleteViewDialog } from "../issue-views/delete-view-dialog";
import { useIssueViewActions } from "../issue-views/use-view-actions";
import { ViewNameInput } from "../issue-views/view-name-input";
import { ViewVisibilityMenuItems } from "../issue-views/view-visibility-menu-items";
import { AppLink } from "../navigation";
import type { ViewSurface } from "./use-view-surface";

const PRESETS = Object.keys(FILTERED_BUILTIN_VIEWS) as FilteredBuiltinViewKey[];

export interface ViewToolsProps {
  surface: ViewSurface;
  /** Absent on the map and the measures, which have no loaded rows to count. */
  controller?: IssueSurfaceController;
  /** The project the factory is filtered on. */
  projectId?: string;
  /** Where Filter and Display go, and the row of what is filtering. */
  controls: HTMLElement | null;
  chips: HTMLElement | null;
  /** The header is too narrow for words. */
  compact: boolean;
  /** Nothing here is filtered: choosing a filter opens a view that is. */
  unfiltered: boolean;
  /** Opens the board or the list, in the given layout when one was chosen. */
  onNeedList: (mode?: ViewMode) => void;
  onOpenView: (viewId: string | null) => void;
}

export function ViewTools(props: ViewToolsProps) {
  const { surface, controller, projectId, controls, chips: below, compact, unfiltered, onNeedList, onOpenView } = props;
  const { activeView } = surface;
  const { t } = useT("factory");
  const { t: ti } = useT("issues");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const actions = useIssueViewActions();
  const builtinLabel = useBuiltinViewLabel();
  const baseline = useViewBaseline() ?? undefined;
  const storeApi = useViewStoreApi();
  const state = useViewStore((s) => s);
  const dateFilter = useViewStore((s) => s.dateFilter);
  const setDateFilter = useViewStore((s) => s.setDateFilter);
  const advancedFilter = useViewStore((s) => s.advancedFilter);
  const { chips } = useFilterChips(dateFilter, setDateFilter, baseline);
  const count = chips.filter((chip) => chip.key !== "advanced").length + countAdvancedConditions(advancedFilter);

  const presetId = isFilteredBuiltinViewKey(activeView?.id) ? activeView.id : null;
  const saved = activeView && !presetId ? activeView : null;
  const viewName = presetId ? builtinLabel(presetId) : activeView?.name;
  const canManage = saved ? actions.canManage(saved) : false;
  const needsSetup = !!saved && canManage && isIssueViewUndefined(saved);
  const modified = saved ? isIssueViewModified(saved, state) : null;
  const dirty = saved ? modified!.filters || modified!.display : count > 0 && !presetId;

  const renameTarget = useIssueViewRenameStore((s) => s.target);
  const startRename = useIssueViewRenameStore((s) => s.start);
  const stopRename = useIssueViewRenameStore((s) => s.stop);
  const renaming = !!saved && renameTarget?.surface === "header" && renameTarget.viewId === saved.id;
  const [deleteTarget, setDeleteTarget] = useState<IssueView | null>(null);

  const { setActive, missing } = surface;
  useEffect(() => {
    if (!missing) return;
    setActive(null);
    toast.info(ti(($) => $.views.unavailable));
  }, [missing, setActive, ti]);

  // Opening the menu from elsewhere ("edit filters" in a list of views).
  const [open, setOpen] = useState(false);
  const editViewId = useIssueViewEditStore((s) => s.viewId);
  const stopEdit = useIssueViewEditStore((s) => s.stop);
  useEffect(() => {
    if (!activeView || editViewId !== activeView.id) return;
    stopEdit();
    setOpen(true);
  }, [activeView, editViewId, stopEdit]);

  // On the map a filter has nothing to narrow: closing the menu on a change
  // shows the list, where it does.
  const before = useRef("");
  const signature = () => JSON.stringify(issueViewDefinitionFromState(storeApi.getState()).query);
  const openChange = (next: boolean) => {
    setOpen(next);
    if (!unfiltered) return;
    if (next) before.current = signature();
    else if (before.current && before.current !== signature()) onNeedList();
  };

  const definition = () => {
    const made = issueViewDefinitionFromState(storeApi.getState());
    // The project is chosen in the header, not in the view's own preferences:
    // a view saved while filtered on it keeps it.
    return projectId ? { ...made, query: { ...made.query, projectFilters: [projectId] } } : made;
  };
  const saveAsNew = () =>
    actions.create({
      scope: { scope_type: "workspace" },
      scopeVariant: state.assigneeTypeFilter === "all" ? null : (state.assigneeTypeFilter as CreateIssueViewRequest["scope_variant"]),
      definition: definition(),
      renameIn: "header",
    });
  const save = () => {
    if (!saved) return;
    const variant = actorKindForViewVariant(saved.scope_variant) !== state.assigneeTypeFilter ? state.assigneeTypeFilter : undefined;
    actions.save(saved, issueViewDefinitionFromState(storeApi.getState()), variant);
  };
  const reset = () => {
    if (activeView && saved) {
      const seed = issueViewSeedDefinition(saved);
      storeApi.setState({ ...seed.query, ...seed.display, assigneeTypeFilter: actorKindForViewVariant(saved.scope_variant) } as Partial<typeof state>);
    } else if (baseline) {
      storeApi.getState().resetFiltersTo(baseline.raw);
    } else {
      storeApi.getState().clearFilters();
    }
  };

  const viewItem = (id: string | null, label: string, icon: React.ReactNode) => (
    <DropdownMenuItem key={id ?? "all"} onClick={() => onOpenView(id)} aria-current={(activeView?.id ?? null) === id ? "true" : undefined}>
      {icon}
      <span className="min-w-0 flex-1 truncate" dir="auto">{label}</span>
      {(activeView?.id ?? null) === id && <Check aria-hidden className="size-3.5 shrink-0" />}
    </DropdownMenuItem>
  );
  const savedViews = [...surface.views, ...surface.projectViews];
  const views = (
    <DropdownMenuGroup>
      <DropdownMenuLabel>{t(($) => $.views.section)}</DropdownMenuLabel>
      {viewItem(null, t(($) => $.views.all_tasks), BUILTIN_VIEW_ICON.all_issues)}
      {PRESETS.map((key) => viewItem(key, builtinLabel(key), BUILTIN_VIEW_ICON[key]))}
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Layers className="size-4 shrink-0" />
          <span className="flex-1">{t(($) => $.views.saved)}</span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="max-h-80 w-64 overflow-y-auto">
          {savedViews.map((view) => viewItem(view.id, view.name, <Layers className="size-4 shrink-0 text-muted-foreground" />))}
          {savedViews.length === 0 && <p className="px-2 py-1.5 text-caption text-muted-foreground">{t(($) => $.views.none_saved)}</p>}
          <DropdownMenuSeparator />
          <DropdownMenuItem render={<AppLink href={paths.views()} />}>{t(($) => $.views.manage)}</DropdownMenuItem>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </DropdownMenuGroup>
  );

  const filter = (
    <IssueFilterMenu
      align="start"
      open={open}
      onOpenChange={openChange}
      leadingSections={views}
      viewBaseline={baseline}
      showAssigneeType
      showRelation
      summaryTitle={viewName ?? t(($) => $.header.filter)}
      tooltip={t(($) => $.header.filter)}
      scopedIssues={controller?.surfaceIssues}
      facetCountsExact={controller?.facetCountsExact ?? false}
      tableFacetCounts={controller?.tableFacetCounts}
      onTableFacetChange={controller?.setActiveTableFacet}
      dateFilter={dateFilter}
      onDateFilterChange={setDateFilter}
      trigger={
        <Button variant="ghost" size="sm" className={cn("relative shrink-0", count > 0 && "text-foreground")} aria-label={compact ? t(($) => $.header.filter) : undefined}>
          <Filter aria-hidden />
          {!compact && t(($) => $.header.filter)}
          {/* On the corner, so a count never moves the buttons after it. */}
          {count > 0 && <span className="absolute -top-1 -right-1 min-w-4 rounded-full bg-brand px-1 text-micro text-brand-foreground tabular-nums">{count}</span>}
        </Button>
      }
    />
  );

  const display = (
    <IssueDisplayControls
      hideFilter
      allowGantt={!!projectId}
      scopedIssues={controller?.surfaceIssues ?? []}
      facetCountsExact={controller?.facetCountsExact ?? false}
      onLayoutSelect={(mode) => unfiltered && onNeedList(mode)}
      displayTrigger={
        <Button variant="ghost" size="sm" className="shrink-0" aria-label={ti(($) => $.display.button)}>
          <SlidersHorizontal aria-hidden />
          {!compact && ti(($) => $.display.button)}
        </Button>
      }
    />
  );

  const shown = count > 0 || !!activeView;
  const row = shown && (
    <div role="group" aria-label={t(($) => $.views.active)} className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-surface-border bg-muted/30 px-4 py-1.5">
      {activeView &&
        (renaming && saved ? (
          <ViewNameInput initial={saved.name} onCommit={(name) => actions.rename(saved, name)} onDone={stopRename} className="w-48" />
        ) : (
          <span className="flex h-6 max-w-72 shrink-0 items-center gap-1 rounded-md bg-background pr-0.5 pl-2 text-caption font-medium shadow-surface">
            {presetId ? BUILTIN_VIEW_ICON[presetId] : <Layers aria-hidden className="size-3.5 shrink-0" />}
            <span className="min-w-0 truncate" dir="auto" title={viewName}>{viewName}</span>
            {saved && (
              <DropdownMenu>
                <DropdownMenuTrigger render={<IconButton variant="ghost" size="icon-xs" label={t(($) => $.views.actions, { name: saved.name })} />}>
                  <MoreHorizontal />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-auto min-w-52">
                  <DropdownMenuGroup>
                    {canManage && (
                      <DropdownMenuItem onClick={() => startRename(saved.id, "header")}>
                        <Pencil className="size-3.5" />
                        {ti(($) => $.views.rename)}
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem
                      onClick={() =>
                        actions.create({
                          scope: { scope_type: "workspace" },
                          scopeVariant: (saved.scope_variant ?? null) as CreateIssueViewRequest["scope_variant"],
                          definition: { query: saved.query, display: saved.display },
                          name: ti(($) => $.views.copy_name, { name: saved.name }),
                          renameIn: "header",
                        })
                      }
                    >
                      <Copy className="size-3.5" />
                      {ti(($) => $.views.duplicate)}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => actions.copyLink(issueViewTarget(wsId, saved, paths).href)}>
                      <Link2 className="size-3.5" />
                      {ti(($) => $.views.copy_link)}
                    </DropdownMenuItem>
                    <ViewVisibilityMenuItems view={saved} actions={actions} />
                  </DropdownMenuGroup>
                  {canManage && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onClick={() => setDeleteTarget(saved)}>
                        <Trash2 className="size-3.5" />
                        {ti(($) => $.views.delete)}
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <IconButton variant="ghost" size="icon-xs" label={t(($) => $.views.close, { name: viewName ?? "" })} onClick={() => onOpenView(null)}>
              <X />
            </IconButton>
          </span>
        ))}
      {chips.map((chip) => (
        <ChipSpan key={chip.key} chip={chip} />
      ))}
      {needsSetup && count === 0 && <span className="text-caption text-muted-foreground">{ti(($) => $.views.setup_hint)}</span>}
      {unfiltered && (count > 0 || !!activeView) && (
        <span className="text-caption text-muted-foreground">
          {t(($) => $.views.not_here)}{" "}
          <Button size="xs" variant="link" className="h-auto p-0" onClick={() => onNeedList()}>{t(($) => $.views.show)}</Button>
        </span>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {(dirty || (!activeView && count > 0)) && (
          <Button size="xs" variant="ghost" onClick={reset}>
            {saved ? ti(($) => $.views.reset) : ti(($) => $.filters.chip_clear)}
          </Button>
        )}
        {dirty &&
          (saved && canManage ? (
            <>
              <Button size="xs" variant="ghost" onClick={saveAsNew}>{ti(($) => $.views.save_as_new)}</Button>
              <Button size="xs" onClick={save}>{ti(($) => $.views.save)}</Button>
            </>
          ) : (
            <Button size="xs" variant="outline" onClick={saveAsNew}>
              {saved ? ti(($) => $.views.save_as_new) : ti(($) => $.views.save_as_view)}
            </Button>
          ))}
      </span>
    </div>
  );

  return (
    <>
      {controls &&
        createPortal(
          <>
            {filter}
            {display}
          </>,
          controls,
        )}
      {below && createPortal(row, below)}
      <DeleteViewDialog
        view={deleteTarget}
        onOpenChange={(next) => !next && setDeleteTarget(null)}
        onConfirm={(view) => actions.remove(view).then(() => setActive(null))}
      />
    </>
  );
}
