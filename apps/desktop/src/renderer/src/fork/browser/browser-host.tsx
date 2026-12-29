// Every open browser tab, kept alive over the tab area. A page would lose its
// state, its login and the agent driving it if it were unmounted with its tab,
// so the ones in the background are only made invisible.

import { useMemo, useRef } from "react";
import { allTabs } from "@/stores/project-tabs";
import { splitTabUrl, useTabStore, type WorkspaceTabGroup } from "@/stores/tab-store";
import { useAgentPages } from "./agent-pages";
import { BrowserView } from "./browser-view";

interface OpenBrowser {
  id: string;
  url: string;
}

function browserOf(url: string): OpenBrowser | null {
  const { pathname, suffix } = splitTabUrl(url);
  const [, , segment, id] = pathname.split("/");
  if (segment !== "browser" || !id) return null;
  return { id, url: new URLSearchParams(suffix).get("url") ?? "" };
}

function openBrowsers(byWorkspace: Record<string, WorkspaceTabGroup>): Map<string, OpenBrowser> {
  const open = new Map<string, OpenBrowser>();
  for (const group of Object.values(byWorkspace)) {
    for (const tab of allTabs(group)) {
      // A tab that moved on can still come back to its page.
      for (const url of [...tab.history.stack, tab.url]) {
        const browser = browserOf(url);
        if (browser) open.set(browser.id, browser);
      }
    }
  }
  return open;
}

export function BrowserHost() {
  const byWorkspace = useTabStore((state) => state.byWorkspace);
  const slug = useTabStore((state) => state.activeWorkspaceSlug);
  const open = useMemo(() => openBrowsers(byWorkspace), [byWorkspace]);
  const group = slug ? byWorkspace[slug] : undefined;
  const front = group?.tabs.find((tab) => tab.id === group.activeTabId);
  const activeId = front ? (browserOf(front.url)?.id ?? null) : null;

  const pages = useAgentPages((state) => state.pages);

  // Tabs restored at launch load when they are first shown, not all at once.
  const visited = useRef(new Set<string>());
  if (activeId) visited.current.add(activeId);

  return [...open.values()]
    .filter((browser) => visited.current.has(browser.id) || pages[browser.id])
    .map((browser) => (
      <BrowserView key={browser.id} tabId={browser.id} initialUrl={browser.url} active={browser.id === activeId} />
    ));
}
