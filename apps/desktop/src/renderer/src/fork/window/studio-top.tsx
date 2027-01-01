// The Studio frame's top bar: the project on the left, Home, Inbox and the
// project's studios in the middle; plans, agents, search and the space on the
// right, then the tools.

import { useEffect, useState, useSyncExternalStore, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchStore } from "@multica/core/command-bar";
import { useCurrentWorkspace, paths } from "@multica/core/paths";
import { useIsGuest } from "@multica/core/permissions";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { MoreHorizontal, Search, Settings } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ActionShortcutKeycaps } from "@multica/views/common/shortcut-keycaps";
import { useT } from "@multica/views/i18n";
import { PlanRings } from "@multica/views/window";
import { StudioAgentsMenu, StudioDock, StudioProjectMenu } from "@multica/views/window/studio";
import { WindowHistoryButtons } from "@/components/window-toolbar";
import { useWindowChrome } from "@/hooks/use-window-chrome";
import { useActiveGroup, useActiveTabUrl, useTabStore } from "@/stores/tab-store";
import { WorkbenchControls } from "../workbench";
import { ticketAccountsOptions } from "../tickets/ticket-queries";
import { useFreeCount } from "../tracker/free-count";
import { goMode } from "./frame";
import { useModeCounts } from "./mode-counts";
import { useHomeProject, useSpaceUrl, useStudio } from "./studio";
import { PanelButton } from "./top-bar";

const NO_DRAG = { WebkitAppRegion: "no-drag" } as CSSProperties;

function Dock({ wsId, slug }: { wsId: string; slug: string }) {
  const { shown, lit } = useStudio(wsId);
  const count = useModeCounts().pilot;
  const workspace = paths.workspace(slug);
  // As a mode does: a tool in front gives way to the page and stays open.
  const go = (path: string) => useTabStore.getState().navigateActiveSession(path);
  const { t } = useT("workbench");
  const { t: tWindow } = useT("window");
  const free = useFreeCount();
  const { data: accounts } = useQuery(ticketAccountsOptions());
  const issues =
    accounts?.linear || accounts?.github
      ? {
          label: tWindow(($) => $.studio.issues),
          count: free,
          countLabel: free === undefined ? undefined : t(($) => $.tracker.free, { count: free }),
          onSelect: () => go(workspace.host("tracker")),
        }
      : null;
  return (
    <StudioDock
      issues={issues}
      studios={shown?.studios ?? null}
      lit={lit}
      count={count}
      onHome={() => goMode("home")}
      onInbox={() => goMode("pilot")}
      onFactory={() => goMode("tasks")}
      onPipeline={() => shown && go(`${workspace.factory()}?project=${encodeURIComponent(shown.projectId)}`)}
      onStudio={(studio) =>
        shown && go(`${workspace.projectFactory(shown.projectId)}?factory=${encodeURIComponent(studio.workflowId)}`)
      }
    />
  );
}

/** Under this width the tools stand behind one button, so that the dock keeps its icons. */
const ROOMY = "(min-width: 1200px)";

function useRoomy(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const media = window.matchMedia?.(ROOMY);
      media?.addEventListener("change", changed);
      return () => media?.removeEventListener("change", changed);
    },
    () => window.matchMedia?.(ROOMY).matches ?? true,
  );
}

/** The tools, as they are reached in the other frame. */
function Tools() {
  const { t } = useT("window");
  const roomy = useRoomy();
  const url = useActiveTabUrl();
  const opened = useActiveGroup()?.tabs.length;
  const [open, setOpen] = useState(false);
  // A tool was opened, in front or beside: the button's panel is done with.
  useEffect(() => setOpen(false), [url, opened]);
  const controls = (
    <>
      <WorkbenchControls className="ml-0 pr-0" />
      <div style={NO_DRAG}>
        <PanelButton />
      </div>
    </>
  );
  if (roomy) return controls;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<IconButton label={t(($) => $.studio.more_tools)} tooltipSide="bottom" className="size-7 text-muted-foreground" style={NO_DRAG} />}>
        <MoreHorizontal className="size-4" />
      </PopoverTrigger>
      <PopoverContent align="end" aria-label={t(($) => $.studio.more_tools)} className="w-auto flex-row items-center gap-0.5 p-1">
        {controls}
      </PopoverContent>
    </Popover>
  );
}

/** Everything that is not a task: the space's pages and the settings, in one list. */
function Gear({ wsId, slug }: { wsId: string; slug: string }) {
  const { t } = useT("window");
  const guest = useIsGuest(wsId);
  const inSpace = useSpaceUrl() !== null;
  const workspace = paths.workspace(slug);
  return (
    <IconButton
      label={t(($) => $.studio.space_and_settings)}
      tooltipSide="bottom"
      aria-current={inSpace ? "page" : undefined}
      className={cn("size-7 text-muted-foreground", inSpace && "bg-surface-selected text-foreground")}
      style={NO_DRAG}
      // The list opens on its first entry, which a guest does not have.
      onClick={() => useTabStore.getState().navigateActiveSession(guest ? `${workspace.settings()}?tab=you` : workspace.agents())}
    >
      <Settings className="size-4" />
    </IconButton>
  );
}

function Menus({ wsId }: { wsId: string }) {
  const { projectId } = useStudio(wsId);
  useHomeProject();
  return <StudioProjectMenu wsId={wsId} activeId={projectId} />;
}

function Right({ wsId }: { wsId: string }) {
  const guest = useIsGuest(wsId);
  return (
    <>
      {/* What is left of each plan. */}
      <div data-slot="studio-plans-slot" className="flex items-center empty:hidden" style={NO_DRAG}>
        <PlanRings wsId={wsId} guest={guest} />
      </div>
      {!guest && <StudioAgentsMenu wsId={wsId} />}
    </>
  );
}

export function StudioTopBar() {
  const { t } = useT("window");
  const workspace = useCurrentWorkspace();
  const { toolbarLeadingInset, hasTitleBarOverlay } = useWindowChrome();
  // The window's own buttons sit in the middle of this taller bar.
  useEffect(() => {
    window.desktopAPI.setStudioTitleBar?.(true);
    return () => window.desktopAPI.setStudioTitleBar?.(false);
  }, []);

  return (
    <header
      data-slot="main-top-bar"
      data-mc="tab-bar"
      data-titlebar-overlay={hasTitleBarOverlay ? "true" : undefined}
      className="relative flex h-13 w-full shrink-0 items-stretch gap-1 border-b border-border pr-2"
      style={{ WebkitAppRegion: "drag" } as CSSProperties}
    >
      <div className="flex min-w-0 shrink-0 items-center gap-1 pr-1" style={{ paddingLeft: toolbarLeadingInset }}>
        {workspace && <Menus wsId={workspace.id} />}
        <div className="flex shrink-0 items-center" style={NO_DRAG}>
          <WindowHistoryButtons gapClassName="gap-0.5" />
        </div>
      </div>
      {workspace ? <Dock wsId={workspace.id} slug={workspace.slug} /> : <div className="flex-1" />}
      <div className="flex shrink-0 items-center gap-1 pl-1">
        {workspace && <Right wsId={workspace.id} />}
        <IconButton
          label={t(($) => $.search)}
          shortcut={<ActionShortcutKeycaps action="openSearch" />}
          tooltipSide="bottom"
          className="size-7 text-muted-foreground"
          style={NO_DRAG}
          onClick={() => useSearchStore.getState().toggle()}
        >
          <Search className="size-4" />
        </IconButton>
        {workspace && <Gear wsId={workspace.id} slug={workspace.slug} />}
        <Tools />
      </div>
    </header>
  );
}
