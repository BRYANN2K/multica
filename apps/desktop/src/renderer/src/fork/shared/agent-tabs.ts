// Tabs agents open and close through the local bridge.

import { useEffect } from "react";
import { closeTabOf, openBrowser, openTerminal } from "./open-tab";

export function useAgentTabs(): void {
  useEffect(() => {
    const api = window.desktopAPI.forkWorkbench;
    const stop = [
      api.onOpenBrowserTab(({ tabId, url }) => openBrowser(url, tabId)),
      api.onCloseBrowserTab(({ tabId }) => closeTabOf("browser", tabId)),
      api.onOpenTerminalTab(({ termId, targetId, title, cwd }) => openTerminal({ targetId, title, cwd }, termId)),
      api.onCloseTerminalTab(({ termId }) => closeTabOf("terminal", termId)),
    ];
    return () => stop.forEach((off) => off());
  }, []);
}
