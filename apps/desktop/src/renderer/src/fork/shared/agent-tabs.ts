// Tabs opened from outside the page: by a link, or by an agent through the
// local bridge.

import { useEffect } from "react";
import { followAgentPages, useAgentPages } from "../browser/agent-pages";
import { closeTabOf, openBrowser, openLink, openTerminal } from "./open-tab";

export function useAgentTabs(): void {
  useEffect(() => {
    const api = window.desktopAPI.forkWorkbench;
    const stop = [
      followAgentPages(),
      api.onOpenBrowserTab(({ tabId, url, agent }) => {
        // Known to have an agent, the page is drawn even in the background.
        if (agent) useAgentPages.getState().update(tabId, {});
        openBrowser(url, tabId, agent);
      }),
      api.onOpenLink(openLink),
      api.onCloseBrowserTab(({ tabId }) => closeTabOf("browser", tabId)),
      api.onOpenTerminalTab(({ termId, targetId, title, cwd }) => openTerminal({ targetId, title, cwd }, termId)),
      api.onCloseTerminalTab(({ termId }) => closeTabOf("terminal", termId)),
    ];
    return () => stop.forEach((off) => off());
  }, []);
}
