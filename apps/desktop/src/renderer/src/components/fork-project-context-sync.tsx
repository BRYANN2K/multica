// Fork-only invisible sync bridge mounted inside DesktopShell.
// Tracks the active Multica project from the active tab (Project tab, Issue tab,
// or Inbox selected issue), reads its attached resources (`github_repo` / `local_directory`),
// resolves matching local checkouts + project worktrees + Multica bare git caches,
// and keeps `useForkWorkbenchStore` automatically synchronized with zero hardcoding.

import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useCurrentWorkspace } from "@multica/core/paths";
import { projectListOptions, projectResourcesOptions } from "@multica/core/projects";
import { issueDetailOptions } from "@multica/core/issues/queries";
import { useActiveGroup } from "@/stores/tab-store";
import { useRenderedRouteStore } from "@/stores/rendered-route-store";
import { useForkWorkbenchStore } from "@/stores/fork-workbench-store";

type RouteTarget =
  | { kind: "project"; id: string }
  | { kind: "issue"; id: string }
  | { kind: "other" };

function parseRouteTarget(url: string): RouteTarget {
  if (!url) return { kind: "other" };
  const hashIdx = url.indexOf("#");
  const withoutHash = hashIdx === -1 ? url : url.slice(0, hashIdx);
  const queryIdx = withoutHash.indexOf("?");
  const pathname = queryIdx === -1 ? withoutHash : withoutHash.slice(0, queryIdx);
  const search = queryIdx === -1 ? "" : withoutHash.slice(queryIdx + 1);
  const segments = pathname.split("/").filter(Boolean);
  const segment = segments[1] ?? "";
  const id = segments[2] ?? "";
  if (segment === "projects" && id) return { kind: "project", id };
  if (segment === "issues" && id) return { kind: "issue", id };
  if (segment === "inbox") {
    const issueKey = new URLSearchParams(search).get("issue");
    if (issueKey) return { kind: "issue", id: issueKey };
  }
  return { kind: "other" };
}

export function ForkProjectContextSync() {
  const workspace = useCurrentWorkspace();
  const wsId = workspace?.id ?? "";

  const group = useActiveGroup();
  const renderedPathname = useRenderedRouteStore((s) => s.pathname);
  const activeTabUrl = useMemo(() => {
    const activeTab = group?.tabs.find((t) => t.id === group.activeTabId);
    return activeTab?.url || renderedPathname || "";
  }, [group, renderedPathname]);

  const target = useMemo(() => parseRouteTarget(activeTabUrl), [activeTabUrl]);

  // Extract issue ID when viewing an issue tab or an inbox-selected issue
  const routeIssueId = target.kind === "issue" ? target.id : "";

  const { data: activeIssue } = useQuery({
    ...issueDetailOptions(wsId, routeIssueId),
    enabled: Boolean(wsId && routeIssueId),
  });

  const { data: projects = [] } = useQuery({
    ...projectListOptions(wsId),
    enabled: Boolean(wsId),
  });

  const storedProjectId = useForkWorkbenchStore((s) => s.activeMulticaProjectId);
  const setActiveMulticaProject = useForkWorkbenchStore((s) => s.setActiveMulticaProject);
  const setProjectSources = useForkWorkbenchStore((s) => s.setProjectSources);
  const setProjectSourcesLoading = useForkWorkbenchStore((s) => s.setProjectSourcesLoading);
  const setSelectedProjectPath = useForkWorkbenchStore((s) => s.setSelectedProjectPath);
  const sourcesVersion = useForkWorkbenchStore((s) => s.sourcesVersion);

  // Determine the effective Multica project ID:
  // 1. Direct project tab (`/:ws/projects/:id`)
  // 2. Issue tab (`/:ws/issues/:id`) or Inbox issue with a `project_id`
  // 3. Previously active Multica project (preserved when switching to Diffs/File/Browser/Terminal tabs!)
  // 4. First project in workspace as initial fallback
  const routeProjectId =
    target.kind === "project"
      ? target.id
      : activeIssue?.project_id
        ? activeIssue.project_id
        : null;

  const effectiveProject = useMemo(() => {
    if (projects.length === 0) return null;
    if (routeProjectId) {
      const byRoute = projects.find((p) => p.id === routeProjectId);
      if (byRoute) return byRoute;
    }
    if (storedProjectId) {
      const byStored = projects.find((p) => p.id === storedProjectId);
      if (byStored) return byStored;
    }
    return projects[0] ?? null;
  }, [projects, routeProjectId, storedProjectId]);

  const effectiveProjectId = effectiveProject?.id ?? null;

  useEffect(() => {
    if (!effectiveProject) return;
    setActiveMulticaProject({
      id: effectiveProject.id,
      title: effectiveProject.title,
      icon: effectiveProject.icon ?? null,
    });
  }, [effectiveProject, setActiveMulticaProject]);

  const { data: resources = [], isFetching: resourcesLoading } = useQuery({
    ...projectResourcesOptions(wsId, effectiveProjectId ?? ""),
    enabled: Boolean(wsId && effectiveProjectId),
  });

  const { repoUrls, localDirs, resourcesKey } = useMemo(() => {
    const urls: string[] = [];
    const dirs: string[] = [];
    for (const res of resources) {
      const ref = res.resource_ref as Record<string, unknown> | undefined;
      if (!ref) continue;
      if (res.resource_type === "github_repo" && typeof ref.url === "string" && ref.url.trim()) {
        urls.push(ref.url.trim());
      } else if (
        res.resource_type === "local_directory" &&
        typeof ref.local_path === "string" &&
        ref.local_path.trim()
      ) {
        dirs.push(ref.local_path.trim());
      }
    }
    return {
      repoUrls: urls,
      localDirs: dirs,
      resourcesKey: `${effectiveProjectId ?? ""}|${urls.join(",")}|${dirs.join(",")}|${sourcesVersion}`,
    };
  }, [effectiveProjectId, resources, sourcesVersion]);

  useEffect(() => {
    if (!effectiveProjectId || !window.desktopAPI?.forkWorkbench?.resolveProjectSources) return;
    if (resourcesLoading && resources.length === 0) return;

    let cancelled = false;
    setProjectSourcesLoading(true);
    void window.desktopAPI.forkWorkbench
      .resolveProjectSources({ repoUrls, localDirs })
      .then((matched) => {
        if (cancelled) return;
        setProjectSources(matched);
        const state = useForkWorkbenchStore.getState();
        // Keep user's explicit "All folders" pick if they opted in for this project;
        // otherwise always bind selectedProjectPath to a source belonging to THIS project.
        if (!state.showAllSources) {
          const currentValid = matched.some((m) => m.path === state.selectedProjectPath);
          if (!currentValid) {
            setSelectedProjectPath(matched[0]?.path ?? "");
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          setProjectSources([]);
        }
      })
      .finally(() => {
        if (!cancelled) setProjectSourcesLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    effectiveProjectId,
    resourcesKey,
    resourcesLoading,
    resources.length,
    repoUrls,
    localDirs,
    setProjectSources,
    setProjectSourcesLoading,
    setSelectedProjectPath,
  ]);

  return null;
}
