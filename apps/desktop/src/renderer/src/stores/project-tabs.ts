// Open tabs belong to the project they were opened in. The group of a workspace
// always holds the tabs on screen, so everything that reads or changes "the
// tabs" keeps doing so; the tabs of the other projects wait beside them and
// take their place when their project is chosen.

import { isHomeUrl } from "./home-url";
import type { TabSession, WorkspaceTabGroup } from "./tab-store";

/** The tabs of one project, and where the person was in them. */
export interface ProjectTabs {
  tabs: TabSession[];
  activeTabId: string;
  recentTabIds: string[];
}

/** Key of the tabs that belong to the workspace itself, not to a project. */
const NO_PROJECT = "";
const keyOf = (projectId: string | null | undefined) => projectId ?? NO_PROJECT;

export const currentProjectId = (group: WorkspaceTabGroup | null | undefined): string | null => group?.projectId ?? null;

/** Every open tab of a workspace, on screen or waiting in another project. */
export function allTabs(group: WorkspaceTabGroup): TabSession[] {
  return [group, ...Object.values(group.otherProjects ?? {})].flatMap((project) => project.tabs);
}

/** How many tabs each project has open. The workspace's own are under `null`. */
export function openTabCounts(group: WorkspaceTabGroup): Map<string | null, number> {
  const count = (tabs: TabSession[]) => tabs.filter((tab) => !isHomeUrl(tab.url)).length;
  return new Map([
    [currentProjectId(group), count(group.tabs)],
    ...Object.entries(group.otherProjects ?? {}).map(([key, { tabs }]) => [key || null, count(tabs)] as const),
  ]);
}

export const hasTabsOf = (group: WorkspaceTabGroup, projectId: string | null): boolean =>
  currentProjectId(group) === projectId || Boolean(group.otherProjects?.[keyOf(projectId)]);

/**
 * Put the tabs of a project on screen and keep the ones that were there.
 * `fresh` is what a project without any open tab starts with.
 */
export function swapProject(
  group: WorkspaceTabGroup,
  projectId: string | null,
  fresh?: () => TabSession,
): WorkspaceTabGroup {
  if (currentProjectId(group) === projectId) return group;
  const { [keyOf(projectId)]: waiting, ...others } = group.otherProjects ?? {};
  let next = waiting;
  if (!next) {
    const tab = fresh?.();
    if (!tab) return group;
    next = { tabs: [tab], activeTabId: tab.id, recentTabIds: [] };
  }
  const { tabs, activeTabId, recentTabIds } = group;
  return {
    ...group,
    ...next,
    projectId,
    otherProjects: { ...others, [keyOf(group.projectId)]: { tabs, activeTabId, recentTabIds } },
  };
}

/** Forget the tabs of a project that is not on screen. */
export function dropProject(group: WorkspaceTabGroup, projectId: string | null): WorkspaceTabGroup {
  const { [keyOf(projectId)]: _dropped, ...otherProjects } = group.otherProjects ?? {};
  return { ...group, otherProjects };
}

/**
 * The group as it is when the project of this tab is on screen, and the way to
 * put a changed one back. A tab that waits can then be changed like any other.
 */
export function withTabOnScreen(
  group: WorkspaceTabGroup,
  tabId: string,
): { group: WorkspaceTabGroup; index: number; back: (next: WorkspaceTabGroup) => WorkspaceTabGroup } | null {
  const shown = currentProjectId(group);
  for (const projectId of [shown, ...Object.keys(group.otherProjects ?? {}).map((key) => key || null)]) {
    const view = swapProject(group, projectId);
    const index = view.tabs.findIndex((tab) => tab.id === tabId);
    if (index >= 0) return { group: view, index, back: (next) => swapProject(next, shown) };
  }
  return null;
}

/** The project a page is about: `/{workspace}/projects/{id}`. `bare` when it is only its address. */
export function projectOfUrl(url: string): { projectId: string; bare: boolean } | null {
  const [, projectId, rest] = /^\/[^/]+\/projects\/([^/?#]+)(.*)$/.exec(url) ?? [];
  return projectId ? { projectId, bare: !rest || rest === "/" } : null;
}
