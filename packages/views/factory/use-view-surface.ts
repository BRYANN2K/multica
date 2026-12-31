"use client";

/**
 * Which view preferences the factory page shows: the built-in surface's, or
 * those of the open saved view. The header needs them on the map too, where
 * no issue surface is mounted, so the choice is made here the same way the
 * surface makes it.
 */

import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useActiveIssueViewStore, issueViewContainerKey } from "@multica/core/issue-views/active-view-store";
import { filteredBuiltinBaseline } from "@multica/core/issue-views/builtin-issue-views";
import { issueViewListOptions } from "@multica/core/issue-views/queries";
import { useActiveIssueView } from "@multica/core/issue-views/use-active-view";
import { useWorkspaceId } from "@multica/core/hooks";
import { getIssueSurfaceViewStore, seedIssueSurfaceViewState } from "@multica/core/issues/stores/surface-view-store";
import { actorKindForViewVariant, issueScopeKey } from "@multica/core/issues/surface/scope";
import type { IssueView } from "@multica/core/api/schemas";

const WORKSPACE_SCOPE = { scope_type: "workspace" } as const;
const NO_VIEWS: IssueView[] = [];

export function useViewSurface(projectId: string | undefined) {
  const wsId = useWorkspaceId();
  const workspace = useActiveIssueView(wsId, WORKSPACE_SCOPE);
  // A project keeps its own saved views: they are offered while it is the filter.
  const projectViews = useQuery({
    ...issueViewListOptions(wsId, { scope_type: "project", scope_id: projectId ?? "" }),
    enabled: !!wsId && !!projectId,
  });
  const ofProject = projectViews.data ?? NO_VIEWS;
  const projectView = workspace.activeView ? undefined : ofProject.find((v) => v.id === workspace.activeViewId);
  const activeView = workspace.activeView ?? projectView ?? null;
  // The surface of a project reads its own slot for the open view.
  const projectKey = projectId ? issueViewContainerKey(wsId, { scope_type: "project", scope_id: projectId }) : "";
  const setContainer = useActiveIssueViewStore((s) => s.setActive);
  useEffect(() => {
    if (projectKey) setContainer(projectKey, projectView?.id ?? null);
  }, [projectKey, projectView?.id, setContainer]);

  const key = activeView ? `view:${activeView.id}` : issueScopeKey({ type: "workspace" });
  const store = useMemo(() => {
    if (activeView) {
      seedIssueSurfaceViewState(key, {
        ...activeView.query,
        ...activeView.display,
        assigneeTypeFilter: actorKindForViewVariant(activeView.scope_variant),
      });
    }
    return getIssueSurfaceViewStore(key);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the seed follows the key
  }, [key]);

  return {
    store,
    baseline: filteredBuiltinBaseline(activeView),
    activeView,
    /** The open view belongs to the filtered project. */
    ofProject: !!projectView,
    views: workspace.views,
    projectViews: ofProject,
    missing: workspace.missing && !projectView && (!projectId || projectViews.isSuccess),
    setActive: workspace.setActive,
  };
}

export type ViewSurface = ReturnType<typeof useViewSurface>;
