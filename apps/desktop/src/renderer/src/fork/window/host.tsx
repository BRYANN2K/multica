// What the window lends to the pages and panels: the place in the center, the
// way to open things there or beside it, and the terminals left running.

import { useMemo, useSyncExternalStore, type ReactNode } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCanonicalIssue, cachedIssueRouteRef } from "@multica/core/issues/canonical-id";
import { paths, useCurrentWorkspace } from "@multica/core/paths";
import { chatSessionsOptions } from "@multica/core/chat/queries";
import { agentListOptions } from "@multica/core/workspace/queries";
import type { Agent } from "@multica/core/types";
import { useT } from "@multica/views/i18n";
import { WindowHostProvider, type OpenTerminal, type WindowHost, type WindowTarget, type WindowTool } from "@multica/views/window";
import { splitTabUrl, useActiveGroup, useActiveTabUrl, useTabStore } from "@/stores/tab-store";
import { isToolUrl, toolSessionsOf } from "@/stores/window-tabs";
import { openBrowser, openDiffs, openFile, openLink, openReview, openTerminal } from "../shared/open-tab";
import { useWorkbenchStore } from "../shared/workbench-store";
import { useStudioPage, type Shown } from "../studio/store";
import { openTerminals, stopTerminal, watchTerminals } from "../terminal/terminal-registry";
import { putBeside } from "./frame";
import { filterProjectOf, issueRefOf, placeOf } from "./model";
import { NEW_TOOL_EVENT } from "./tool-strip";

function front(): { slug: string; activeId: string } | null {
  const { activeWorkspaceSlug: slug, byWorkspace } = useTabStore.getState();
  const group = slug ? byWorkspace[slug] : undefined;
  return slug && group ? { slug, activeId: group.activeTabId } : null;
}

function show(target: WindowTarget, slug: string, wsId: string, client: QueryClient, beside: boolean): void {
  const workspace = paths.workspace(slug);
  const openPath = (path: string) => useTabStore.getState().openTab(path, "", { activate: true });
  switch (target.kind) {
    case "issue":
      return void openPath(workspace.issueDetail(cachedIssueRouteRef(client, wsId, target.id)));
    case "chat":
      return void openPath(workspace.chatSession(target.id));
    case "link":
      return openLink({ url: target.url });
    case "review":
      return openReview(target.issueId, target.pull ? { pull: target.pull } : undefined);
    case "changes":
      return openDiffs();
    case "file":
      // Beside, the file in the center stays where it is.
      return openFile({ root: target.root, path: target.path }, { newTab: beside });
    case "terminal": {
      const store = useTabStore.getState();
      const group = store.byWorkspace[slug];
      const tab = group?.tabs.find((candidate) => splitTabUrl(candidate.url).pathname === `/${slug}/terminal/${target.id}`);
      if (tab) store.setActiveTab(tab.id);
      return;
    }
    case "new-terminal":
      return openTerminal({ targetId: target.targetId, title: target.title, cwd: target.cwd });
    case "this-mac": {
      // The strip shows the tools of the project in view: look at none, and at the last of them.
      const store = useTabStore.getState();
      store.setViewProject(null);
      const group = store.byWorkspace[slug];
      const loose = group ? toolSessionsOf(group).filter((tab) => !tab.projectId) : [];
      const last = group?.recentTabIds.find((id) => loose.some((tab) => tab.id === id)) ?? loose[0]?.id;
      if (last) store.setActiveTab(last);
      return;
    }
  }
}

/** Open it, and when asked beside, give the center back to what was there. */
export function openTarget(
  target: WindowTarget,
  how: { beside?: boolean } | undefined,
  context: { wsId: string; client: QueryClient; framed: boolean },
): void {
  const before = front();
  if (!before) return;
  const beside = Boolean(how?.beside && context.framed);
  show(target, before.slug, context.wsId, context.client, beside);
  if (!beside) return;
  const after = front();
  // Already in front: `putBeside` finds the center something else.
  if (!after) return;
  if (after.activeId !== before.activeId) useTabStore.getState().setActiveTab(before.activeId);
  putBeside(after.activeId);
}

function useRunningTerminals(agents: Agent[]): OpenTerminal[] {
  const live = useSyncExternalStore(watchTerminals, openTerminals);
  const group = useActiveGroup();
  // A terminal is of the project its tool was opened in.
  const projects = useMemo(() => {
    const byId = new Map<string, string | null>();
    for (const tab of group ? toolSessionsOf(group) : []) {
      const [, , page, id] = splitTabUrl(tab.url).pathname.split("/");
      if (page === "terminal" && id) byId.set(decodeURIComponent(id), tab.projectId ?? null);
    }
    return byId;
  }, [group]);
  return useMemo(
    () =>
      live.flatMap((terminal) => {
        const { phase, label, driver, chat } = terminal.getStatus();
        if (phase !== "running") return [];
        const holder =
          driver && !driver.held
            ? driver.name
            : (agents.find((agent) => agent.id === chat?.agentId)?.name ?? null);
        const projectId = projects.get(terminal.id);
        return [{ id: terminal.id, title: label || terminal.id, agentName: holder, startedAt: terminal.startedAt, projectId }];
      }),
    [live, agents, projects],
  );
}

const NO_AGENTS: Agent[] = [];

/** True when a studio is in front and took it. */
function inStudio(shown: Shown): boolean {
  const { page } = useStudioPage.getState();
  page?.open(shown);
  return page !== null;
}

function useHost(framed: boolean): WindowHost {
  const wsId = useCurrentWorkspace()?.id ?? "";
  const client = useQueryClient();
  const url = useActiveTabUrl() ?? "/";
  const group = useActiveGroup();
  const projectId = group?.projectId ?? null;
  const looseTools = group ? toolSessionsOf(group).filter((tab) => !tab.projectId).length : 0;
  const { canonicalId, issue } = useCanonicalIssue(wsId, issueRefOf(url) ?? "");
  const { data: agents = NO_AGENTS } = useQuery({ ...agentListOptions(wsId), enabled: !!wsId });
  const terminals = useRunningTerminals(agents);
  // The panel tells about what is in the middle: its own project, or none.
  const front = group?.tabs.find((tab) => tab.id === group.activeTabId);
  const tool = front && isToolUrl(front.url) ? front : null;
  const { pathname, suffix } = splitTabUrl(url);
  const sessionId = pathname.split("/")[2] === "chat" ? new URLSearchParams(suffix).get("session") : null;
  const { data: sessions } = useQuery({ ...chatSessionsOptions(wsId), enabled: !!wsId && !!sessionId });
  const project = tool
    ? (tool.projectId ?? null)
    : issueRefOf(url)
      ? (issue?.project_id ?? null)
      : (filterProjectOf(url) ?? sessions?.find((session) => session.id === sessionId)?.project_id ?? null);
  const place = useMemo(() => placeOf(url, project, canonicalId), [url, project, canonicalId]);

  const { t } = useT("workbench");
  // The names the top bar's buttons carry, for the search.
  const tools = useMemo<WindowTool[]>(
    () => [
      { id: "terminal", label: t(($) => $.tab.terminal), run: () => window.dispatchEvent(new Event(NEW_TOOL_EVENT)) },
      { id: "browser", label: t(($) => $.tab.browser), run: () => openBrowser() },
      // A studio shows its own in its viewer.
      { id: "changes", label: t(($) => $.tab.diffs), run: () => inStudio("changes") || openDiffs() },
      { id: "files", label: t(($) => $.tab.files), run: () => inStudio("files") || useWorkbenchStore.getState().togglePanel() },
    ],
    [t],
  );

  return useMemo<WindowHost>(
    () => ({
      place,
      projectId,
      open: (target, how) => openTarget(target, how, { wsId, client, framed }),
      terminals,
      stopTerminal,
      looseTools,
      tools,
    }),
    [place, projectId, terminals, wsId, client, framed, looseTools, tools],
  );
}

/** Around the shell. Outside the full window the pages get no host, as on the web. */
export function FrameHost({ framed, children }: { framed: boolean; children: ReactNode }) {
  const host = useHost(framed);
  // One tree in both layouts, so that switching remounts nothing.
  return <WindowHostProvider host={framed ? host : null}>{children}</WindowHostProvider>;
}
