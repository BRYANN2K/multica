// The rail on the pages that are not a studio: the tools of the project in
// view, and the details of the page.

import { useT } from "@multica/views/i18n";
import { useCurrentWorkspace } from "@multica/core/paths";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { ArrowLeft } from "@multica/ui/icons";
import { useActiveGroup, useTabStore } from "@/stores/tab-store";
import { isToolUrl, pageSessionOf } from "@/stores/window-tabs";
import { WorkbenchControls } from "../workbench-controls";
import { useOnHome } from "../window/frame";
import { useSpaceUrl } from "../window/studio";
import { PanelButton } from "../window/top-bar";
import { useStudioPage } from "./store";

export function PageRail() {
  const { t } = useT("window");
  const group = useActiveGroup();
  const onHome = useOnHome();
  const inSpace = useSpaceUrl() !== null;
  // The Studio page draws its own, about its task.
  const taken = useStudioPage((state) => state.page !== null || state.bare);
  const workspace = useCurrentWorkspace();
  if (!workspace || !group || onHome || inSpace || taken) return null;
  const front = group.tabs.find((tab) => tab.id === group.activeTabId);
  const page = pageSessionOf(group);
  return (
    <div
      role="toolbar"
      aria-orientation="vertical"
      aria-label={t(($) => $.rail.label)}
      data-slot="studio-rail"
      className="flex w-11 shrink-0 flex-col items-center gap-1 border-l border-border py-2"
    >
      {front && isToolUrl(front.url) && page ? (
        <IconButton
          label={t(($) => $.rail.page)}
          tooltipSide="left"
          className="size-7 text-muted-foreground"
          onClick={() => useTabStore.getState().setActiveTab(page.id)}
        >
          <ArrowLeft className="size-3.5" />
        </IconButton>
      ) : null}
      <PanelButton />
      <span aria-hidden className="my-1 h-px w-5 bg-border" />
      <WorkbenchControls className="ml-0 flex-col gap-1 pr-0" />
    </div>
  );
}
