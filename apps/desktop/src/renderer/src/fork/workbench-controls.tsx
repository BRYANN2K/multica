// The workbench's buttons at the end of the tab bar.

import type { CSSProperties } from "react";
import { Folder, GitBranch, Globe } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "@multica/views/i18n";
import { splitTabUrl, useActiveGroup, useTabStore } from "@/stores/tab-store";
import { isToolUrl } from "@/stores/window-tabs";
import { openBrowser, openDiffs } from "./shared/open-tab";
import { useWorkbenchStore } from "./shared/workbench-store";
import { TerminalMenu } from "./terminal/terminal-menu";
import { useFramed } from "./window/frame";

const BUTTON = "size-7 text-faint-foreground";
const isBrowser = (url: string) => splitTabUrl(url).pathname.split("/")[2] === "browser";

export function WorkbenchControls({ className }: { className?: string }) {
  const { t } = useT("workbench");
  const slug = useTabStore((state) => state.activeWorkspaceSlug);
  const panelOpen = useWorkbenchStore((state) => state.panelOpen);
  const togglePanel = useWorkbenchStore((state) => state.togglePanel);
  const { t: tWindow } = useT("window");
  const framed = useFramed();
  const group = useActiveGroup();
  if (!slug) return null;
  // In the full window the tool row only shows over a tool: from a page, these
  // buttons are the way back to the ones already open for the project.
  const open =
    framed && group
      ? group.tabs.filter((tab) => isToolUrl(tab.url) && (tab.projectId ?? null) === (group.projectId ?? null))
      : [];
  const showBrowser = () => {
    const pages = open.filter((tab) => isBrowser(tab.url));
    // Already looking at one: another is wanted.
    if (pages.length === 0 || pages.some((tab) => tab.id === group?.activeTabId)) return openBrowser();
    const last = group?.recentTabIds.find((id) => pages.some((tab) => tab.id === id)) ?? pages[0]!.id;
    useTabStore.getState().setActiveTab(last);
  };
  return (
    <div
      data-slot="fork-workbench-controls"
      className={cn("relative z-20 ml-auto flex shrink-0 items-center gap-0.5 pr-2.5", className)}
      style={{ WebkitAppRegion: "no-drag" } as CSSProperties}
    >
      <TerminalMenu
        lead={
          open.length > 0
            ? { heading: tWindow(($) => $.strip.opened), items: open.map((tab) => ({ value: `open:${tab.id}`, label: tab.title })) }
            : undefined
        }
        onPickLead={(value) => useTabStore.getState().setActiveTab(value.slice("open:".length))}
      />
      <IconButton label={t(($) => $.tab.browser)} tooltipSide="bottom" className={BUTTON} onClick={showBrowser}>
        <Globe className="size-3.5" />
      </IconButton>
      <IconButton label={t(($) => $.tab.diffs)} tooltipSide="bottom" className={BUTTON} onClick={openDiffs}>
        <GitBranch className="size-3.5" />
      </IconButton>
      <IconButton
        label={panelOpen ? t(($) => $.files.hide) : t(($) => $.files.show)}
        tooltipSide="bottom"
        aria-pressed={panelOpen}
        className={cn(BUTTON, panelOpen && "bg-muted text-foreground")}
        onClick={togglePanel}
      >
        <Folder className="size-3.5" />
      </IconButton>
    </div>
  );
}
