// The workbench's buttons at the end of the tab bar.

import type { CSSProperties } from "react";
import { Folder, GitBranch, Globe } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "@multica/views/i18n";
import { useTabStore } from "@/stores/tab-store";
import { openBrowser, openDiffs } from "./shared/open-tab";
import { useWorkbenchStore } from "./shared/workbench-store";
import { TerminalMenu } from "./terminal/terminal-menu";

const BUTTON = "size-7 text-faint-foreground";

export function WorkbenchControls({ className }: { className?: string }) {
  const { t } = useT("workbench");
  const slug = useTabStore((state) => state.activeWorkspaceSlug);
  const panelOpen = useWorkbenchStore((state) => state.panelOpen);
  const togglePanel = useWorkbenchStore((state) => state.togglePanel);
  if (!slug) return null;
  return (
    <div
      data-slot="fork-workbench-controls"
      className={cn("relative z-20 ml-auto flex shrink-0 items-center gap-0.5 pr-2.5", className)}
      style={{ WebkitAppRegion: "no-drag" } as CSSProperties}
    >
      <TerminalMenu />
      <IconButton label={t(($) => $.tab.browser)} tooltipSide="bottom" className={BUTTON} onClick={() => openBrowser()}>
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
