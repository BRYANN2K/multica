// Going home: there is one per project scope, so going there finds its tab or
// makes it, and never replaces the page in front.

import { useChatStore } from "@multica/core/chat";
import { homeLeads, homeUrl, isHomeUrl } from "@/stores/home-url";
import { currentProjectId } from "@/stores/project-tabs";
import { splitTabUrl, useTabStore } from "@/stores/tab-store";

export function goHome(agentId?: string | null): void {
  const { activeWorkspaceSlug: slug, byWorkspace, addTab, setActiveTab, navigateActiveSession } = useTabStore.getState();
  const group = slug ? byWorkspace[slug] : undefined;
  if (!slug || !group) return;
  const homes = group.tabs.filter((tab) => isHomeUrl(tab.url));
  let id = (homes.find((tab) => tab.id === group.activeTabId) ?? homes[0])?.id;
  if (!id) {
    id = addTab(homeUrl(slug), "");
    // The chat keeps the project it was last in; a new home is about the one on screen.
    useChatStore.getState().setSelectedProjectId?.(currentProjectId(group));
  }
  setActiveTab(id);
  // The Chat page takes the agent from the address and starts a new chat with it.
  if (agentId) navigateActiveSession(`${homeUrl(slug)}&agent=${encodeURIComponent(agentId)}`, { replace: true });
}

/**
 * In the full window, asking the Chat page for a new chat leads home instead of
 * turning the page in front into one. False when the address is something else.
 */
export function routeHome(path: string): boolean {
  if (!homeLeads()) return false;
  const { pathname, suffix } = splitTabUrl(path);
  if (pathname !== `/${useTabStore.getState().activeWorkspaceSlug}/chat`) return false;
  const params = new URLSearchParams(suffix.split("#")[0]);
  // `here`: asked from the discussions' own list, which stays beside the new one.
  if (params.get("session") || params.get("run") || params.get("here")) return false;
  const agent = params.get("agent");
  if (!agent && params.get("new") !== "1" && params.get("home") !== "1") return false;
  goHome(agent);
  return true;
}
