// What a tab is in the full window: only a tool is one. A page replaces the
// page before it, so a workspace holds a single page session, and beside it the
// terminals, web pages, files and changes a person keeps open, each with the
// project it belongs to. These rules are pure; `tab-store.ts` applies them.

import type { ProjectTabs } from "./project-tabs";
import type { TabSession, WorkspaceTabGroup } from "./tab-store";

export type ToolKind = "terminal" | "browser" | "file" | "diffs";

/** Where the window has been, pages and tools alike: one back and forward. */
export interface Trail {
  stack: string[];
  index: number;
}

const TRAIL_MAX = 100;

const pathOf = (url: string): string => url.split(/[?#]/, 1)[0]!;

export function toolKind(url: string): ToolKind | null {
  const [, , page, id, , action] = pathOf(url).split("/");
  switch (page) {
    case "terminal":
    case "browser":
      return id ? page : null;
    case "file":
    case "files":
    case "chat-preview":
      return "file";
    case "attachments":
      return action === undefined && pathOf(url).endsWith("/preview") ? "file" : null;
    case "diffs":
      return "diffs";
    default:
      return null;
  }
}

export const isToolUrl = (url: string): boolean => toolKind(url) !== null;

/** Two addresses with the same key are the same tool. */
export function toolKey(url: string, projectId: string | null): string {
  const path = pathOf(url);
  const page = path.split("/")[2];
  if (page === "file") {
    const query = new URLSearchParams(url.slice(path.length).split("#", 1)[0]);
    return `${path}?${query.get("root") ?? ""}\n${query.get("path") ?? ""}\n${query.get("ref") ?? ""}`;
  }
  // Each project has its own list of files and of changes.
  return page === "files" || page === "diffs" ? `${path}#${projectId ?? ""}` : path;
}

export const pageSessionOf = (group: WorkspaceTabGroup): TabSession | undefined =>
  group.tabs.find((tab) => !isToolUrl(tab.url));

export const toolSessionsOf = (group: WorkspaceTabGroup): TabSession[] =>
  group.tabs.filter((tab) => isToolUrl(tab.url));

/** The tool already showing this address, in the project that asks. */
export function findTool(group: WorkspaceTabGroup, url: string, projectId: string | null): TabSession | undefined {
  if (!isToolUrl(url)) return undefined;
  return group.tabs.find(
    (tab) => isToolUrl(tab.url) && toolKey(tab.url, tab.projectId ?? null) === toolKey(url, projectId),
  );
}

/**
 * The session an address is shown in: the page for a page, for a tool the one
 * that already has it or the one in front when it only changes its address.
 * Null when a new tool has to be opened.
 */
export function sessionFor(group: WorkspaceTabGroup, url: string, replace: boolean): TabSession | null {
  const kind = toolKind(url);
  if (!kind) return pageSessionOf(group) ?? null;
  const front = group.tabs.find((tab) => tab.id === group.activeTabId);
  const open = findTool(group, url, front?.projectId ?? group.projectId ?? null);
  if (open) return open;
  // A browser that loads a page, a file tab that shows another file.
  if (front && !front.pinned && toolKind(front.url) === kind && (replace || kind === "file")) return front;
  return null;
}

const isGrouped = (group: WorkspaceTabGroup): boolean => group.otherProjects !== undefined;

/** One page session and no tabs waiting in another project. */
export function isFlat(group: WorkspaceTabGroup): boolean {
  return !isGrouped(group) && group.tabs.filter((tab) => !isToolUrl(tab.url)).length === 1;
}

export interface Flattened {
  group: WorkspaceTabGroup;
  /** Page tabs that stop being tabs, most recently used first. They become recent pages. */
  dropped: TabSession[];
}

/**
 * The tabs of the former layout as the window holds them: every tool stays, in
 * the project it was open in, and of the pages only the one last looked at.
 * A group that is already flat comes back as it is.
 */
export function flattenGroup(group: WorkspaceTabGroup, fallback: () => TabSession): Flattened {
  if (isFlat(group)) return { group, dropped: [] };
  const projects: [string | null, ProjectTabs][] = [
    [group.projectId ?? null, group],
    ...Object.entries(group.otherProjects ?? {}).map(
      ([key, project]) => [key || null, project] as [string | null, ProjectTabs],
    ),
  ];
  const seen = new Set<string>();
  const tools: TabSession[] = [];
  const pages: TabSession[] = [];
  for (const [projectId, project] of projects) {
    // In front first, then as they were last used, then as they stand.
    const rank = (id: string) => {
      if (id === project.activeTabId) return -1;
      const at = project.recentTabIds.indexOf(id);
      return at < 0 ? project.recentTabIds.length : at;
    };
    pages.push(...project.tabs.filter((tab) => !isToolUrl(tab.url)).sort((a, b) => rank(a.id) - rank(b.id)));
    for (const tab of project.tabs) {
      if (!isToolUrl(tab.url)) continue;
      const owner = tab.projectId !== undefined ? tab.projectId : projectId;
      const key = toolKey(tab.url, owner);
      if (seen.has(key)) continue;
      seen.add(key);
      tools.push({ ...tab, projectId: owner });
    }
  }

  const page = pages[0] ?? fallback();
  const front = tools.find((tab) => tab.id === group.activeTabId);
  const tabs = [page, ...tools];
  const { otherProjects: _waiting, ...rest } = group;
  return {
    group: {
      ...rest,
      projectId: front ? (front.projectId ?? null) : (group.projectId ?? null),
      tabs,
      activeTabId: front?.id ?? page.id,
      recentTabIds: group.recentTabIds.filter((id) => tabs.some((tab) => tab.id === id)),
    },
    dropped: pages.slice(1),
  };
}

/** Back to the former layout: each tool returns to the tabs of its project. */
export function splitGroup(group: WorkspaceTabGroup): WorkspaceTabGroup {
  if (!group.trail && !group.tabs.some((tab) => tab.projectId !== undefined)) return group;
  const front = group.tabs.find((tab) => tab.id === group.activeTabId);
  const shown = (front && isToolUrl(front.url) ? front.projectId : group.projectId) ?? null;
  const byProject = new Map<string | null, TabSession[]>([[shown, []]]);
  for (const { projectId, unseen: _unseen, ...tab } of group.tabs) {
    const owner = isToolUrl(tab.url) ? (projectId ?? null) : shown;
    byProject.set(owner, [...(byProject.get(owner) ?? []), tab]);
  }
  const others = [...byProject].filter(([projectId]) => projectId !== shown);
  const tabs = byProject.get(shown)!;
  const { trail: _trail, projectId: _projectId, otherProjects: _otherProjects, ...rest } = group;
  return {
    ...rest,
    tabs,
    activeTabId: tabs.some((tab) => tab.id === group.activeTabId) ? group.activeTabId : tabs[0]!.id,
    recentTabIds: group.recentTabIds.filter((id) => tabs.some((tab) => tab.id === id)),
    ...((shown !== null || others.length > 0) && {
      projectId: shown,
      otherProjects: Object.fromEntries(
        others.map(([projectId, list]) => [
          projectId ?? "",
          { tabs: list, activeTabId: list[0]!.id, recentTabIds: [] },
        ]),
      ),
    }),
  };
}

export function recordVisit(trail: Trail | undefined, from: string | undefined, url: string, replace: boolean): Trail {
  const base = trail && trail.stack.length > 0 ? trail : { stack: from ? [from] : [url], index: 0 };
  if (base.stack[base.index] === url) return base;
  if (replace) {
    const stack = [...base.stack];
    stack[base.index] = url;
    return { stack, index: base.index };
  }
  const stack = [...base.stack.slice(0, base.index + 1), url].slice(-TRAIL_MAX);
  return { stack, index: stack.length - 1 };
}

/** A closed tool is no longer a place to go back to. */
export function forgetVisits(trail: Trail | undefined, gone: (url: string) => boolean): Trail | undefined {
  if (!trail) return trail;
  let index = 0;
  const stack: string[] = [];
  trail.stack.forEach((url, at) => {
    if (gone(url) || stack[stack.length - 1] === url) return;
    stack.push(url);
    if (at <= trail.index) index = stack.length - 1;
  });
  return { stack, index };
}

/** A saved trail, read as untrusted: addresses of this workspace only. */
export function restoreTrail(value: unknown, keep: (url: string) => boolean): Trail | undefined {
  const trail = value as Partial<Trail> | null | undefined;
  if (!trail || !Array.isArray(trail.stack)) return undefined;
  const stack = trail.stack.filter((url): url is string => typeof url === "string" && keep(url)).slice(-TRAIL_MAX);
  if (stack.length === 0) return undefined;
  const index = typeof trail.index === "number" ? trail.index : stack.length - 1;
  return { stack, index: Math.min(Math.max(Math.trunc(index), 0), stack.length - 1) };
}
