// Tabs opened from outside the page: by a link, or by an agent through the
// local bridge.

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getCurrentWsId } from "@multica/core/platform";
import { followAgentPages, useAgentPages } from "../browser/agent-pages";
import { agentProject } from "./agent-project";
import { closeTabOf, openBrowser, openLink, openTerminal } from "./open-tab";

export function useAgentTabs(): void {
  const client = useQueryClient();
  useEffect(() => {
    const api = window.desktopAPI.forkWorkbench;
    const projectOf = (agent = "") => agentProject(client, getCurrentWsId() ?? "", agent);
    const stop = [
      followAgentPages(),
      api.onOpenBrowserTab(({ tabId, url, agent }) => {
        // Known to have an agent, the page is drawn even in the background.
        if (agent) useAgentPages.getState().update(tabId, {});
        openBrowser(url, tabId, agent, { projectId: projectOf(agent) });
      }),
      api.onOpenLink(openLink),
      api.onCloseBrowserTab(({ tabId }) => closeTabOf("browser", tabId)),
      // Only agents ask for a terminal this way: it opens behind what the person reads.
      api.onOpenTerminalTab(({ termId, targetId, title, cwd, agent }) =>
        openTerminal({ targetId, title, cwd }, termId, { background: true, projectId: projectOf(agent) }),
      ),
      api.onCloseTerminalTab(({ termId }) => closeTabOf("terminal", termId)),
    ];
    return () => stop.forEach((off) => off());
  }, [client]);
}
