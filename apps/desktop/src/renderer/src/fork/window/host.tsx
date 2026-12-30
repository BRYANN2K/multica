// What the window lends to the pages and panels: the place in the center, the
// way to open things there or beside it, and the terminals left running.

import { useMemo, useSyncExternalStore, type ReactNode } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCanonicalIssue, cachedIssueRouteRef } from "@multica/core/issues/canonical-id";
import { paths, useCurrentWorkspace } from "@multica/core/paths";
import { agentListOptions } from "@multica/core/workspace/queries";
import type { Agent } from "@multica/core/types";
import { WindowHostProvider, type OpenTerminal, type WindowHost, type WindowTarget } from "@multica/views/window";
import { currentProjectId } from "@/stores/project-tabs";
import { splitTabUrl, useActiveGroup, useActiveTabUrl, useTabStore } from "@/stores/tab-store";
import { openDiffs, openFile, openLink, openReview, openTerminal } from "../shared/open-tab";
import { openTerminals, stopTerminal, watchTerminals } from "../terminal/terminal-registry";
import { putBeside, useFramed } from "./frame";
import { issueRefOf, placeOf } from "./model";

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
  return useMemo(
    () =>
      live.flatMap((terminal) => {
        const { phase, label, driver, chat } = terminal.getStatus();
        if (phase !== "running") return [];
        const holder =
          driver && !driver.held
            ? driver.name
            : (agents.find((agent) => agent.id === chat?.agentId)?.name ?? null);
        return [{ id: terminal.id, title: label || terminal.id, agentName: holder, startedAt: terminal.startedAt }];
      }),
    [live, agents],
  );
}

const NO_AGENTS: Agent[] = [];

function useHost(): WindowHost {
  const wsId = useCurrentWorkspace()?.id ?? "";
  const client = useQueryClient();
  const framed = useFramed();
  const url = useActiveTabUrl() ?? "/";
  const projectId = currentProjectId(useActiveGroup());
  const { canonicalId, issue } = useCanonicalIssue(wsId, issueRefOf(url) ?? "");
  const { data: agents = NO_AGENTS } = useQuery({ ...agentListOptions(wsId), enabled: !!wsId });
  const terminals = useRunningTerminals(agents);
  // A task says which project it is of, whatever tabs it was opened among.
  const project = issue?.project_id ?? projectId;
  const place = useMemo(() => placeOf(url, project, canonicalId), [url, project, canonicalId]);

  return useMemo<WindowHost>(
    () => ({
      place,
      open: (target, how) => openTarget(target, how, { wsId, client, framed }),
      terminals,
      stopTerminal,
    }),
    [place, terminals, wsId, client, framed],
  );
}

/** Around the shell. Outside the full window the pages get no host, as on the web. */
export function FrameHost({ children }: { children: ReactNode }) {
  const framed = useFramed();
  const host = useHost();
  // The contract has no "none": `useWindowHost` already reads null as absent,
  // and the tree stays the same so that switching the layout remounts nothing.
  return <WindowHostProvider host={framed ? host : (null as unknown as WindowHost)}>{children}</WindowHostProvider>;
}
