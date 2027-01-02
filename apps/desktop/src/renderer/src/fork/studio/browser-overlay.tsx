// What the Studio page lends to a web page drawn in its view: the agent at
// hand while the chat is folded, and a tab behind that remembers the address.

import { useStudioStore } from "@multica/core/window";
import { AgentBar, type PageNotes } from "@multica/views/window/studio-task";
import { splitTabUrl, useTabStore } from "@/stores/tab-store";
import { allTabs } from "@/stores/project-tabs";

/** The agent bar, while the chat is not beside the page. */
export function BrowserOverlay({ issueId, notes }: { issueId: string; notes: PageNotes }) {
  const chat = useStudioStore((state) => state.browserChat[issueId] ?? false);
  const setBrowserChat = useStudioStore((state) => state.setBrowserChat);
  return chat ? null : <AgentBar issueId={issueId} notes={notes} onOpenChat={() => setBrowserChat(issueId, true)} />;
}

/** The address of a page whose tab is not in front, so that a restart finds it where it was. */
export function keepAddress(browserId: string, url: string): void {
  const { byWorkspace } = useTabStore.getState();
  for (const [slug, group] of Object.entries(byWorkspace)) {
    const tab = allTabs(group).find((candidate) => splitTabUrl(candidate.url).pathname === `/${slug}/browser/${browserId}`);
    if (!tab) continue;
    const next = `/${slug}/browser/${browserId}?${new URLSearchParams({ url })}`;
    if (tab.url === next) return;
    const stack = tab.history.stack.map((entry, at) => (at === tab.history.index ? next : entry));
    const moved = { ...tab, url: next, history: { ...tab.history, stack } };
    useTabStore.setState({
      byWorkspace: { ...byWorkspace, [slug]: { ...group, tabs: group.tabs.map((entry) => (entry.id === tab.id ? moved : entry)) } },
    });
    return;
  }
}
