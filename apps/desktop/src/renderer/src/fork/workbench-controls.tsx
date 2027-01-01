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
import { putBeside, useFramed, useOnHome } from "./window/frame";

const BUTTON = "size-7 text-faint-foreground";
const isBrowser = (url: string) => splitTabUrl(url).pathname.split("/")[2] === "browser";

export function WorkbenchControls({ className }: { className?: string }) {
  const { t } = useT("workbench");
  const slug = useTabStore((state) => state.activeWorkspaceSlug);
  const panelOpen = useWorkbenchStore((state) => state.panelOpen);
  const togglePanel = useWorkbenchStore((state) => state.togglePanel);
  const { t: tWindow } = useT("window");
  const framed = useFramed();
  const onHome = useOnHome();
  const group = useActiveGroup();
  if (!slug) return null;
  // In the full window, clicking Browser or Diffs from a page opens it directly
  // in the right pane beside the current chat/run/factory without replacing it.
  const open =
    framed && group
      ? group.tabs.filter((tab) => isToolUrl(tab.url) && (tab.projectId ?? null) === (group.projectId ?? null))
      : [];
  const openInRightIfFramed = (run: () => void) => {
    if (!framed || onHome) return run();
    const prevActive = group?.activeTabId ?? null;
    run();
    const nextActive = useTabStore.getState().byWorkspace[slug]?.activeTabId ?? null;
    if (nextActive && nextActive !== prevActive) {
      if (prevActive) useTabStore.getState().setActiveTab(prevActive);
      putBeside(nextActive);
    }
  };
  const showBrowser = () => {
    const pages = open.filter((tab) => isBrowser(tab.url));
    if (pages.length === 0 || pages.some((tab) => tab.id === group?.activeTabId)) {
      return openInRightIfFramed(() => openBrowser());
    }
    const last = group?.recentTabIds.find((id) => pages.some((tab) => tab.id === id)) ?? pages[0]!.id;
    if (framed && !onHome) putBeside(last);
    else useTabStore.getState().setActiveTab(last);
  };
  const showDiffs = () => openInRightIfFramed(openDiffs);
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
      <IconButton label={t(($) => $.tab.diffs)} tooltipSide="bottom" className={BUTTON} onClick={showDiffs}>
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
