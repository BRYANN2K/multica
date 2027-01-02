// The window's top bar: the workspace and the way around on the left, the home
// and the four modes in the middle, what opens on the right.

import type { CSSProperties, KeyboardEvent } from "react";
import { useSearchStore } from "@multica/core/command-bar";
import { useWindowStore, VISIBLE_WINDOW_MODES, type WindowMode } from "@multica/core/window";
import { House, PanelLeft, PanelRight, Search } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { useSidebar } from "@multica/ui/components/ui/sidebar";
import { cn } from "@multica/ui/lib/utils";
import { SegmentedToggle } from "@multica/views/common/segmented-toggle";
import { ActionShortcutKeycaps } from "@multica/views/common/shortcut-keycaps";
import { useT } from "@multica/views/i18n";
import { useAppShell } from "@multica/views/layout";
import { WindowHistoryButtons } from "@/components/window-toolbar";
import { useWindowChrome } from "@/hooks/use-window-chrome";
import { WorkbenchControls } from "../workbench";
import { useWorkbenchStore } from "../shared/workbench-store";
import { goMode, toggleRightPanel, useBesideTab, useLitMode, usePanelOpen, usePanelRoom } from "./frame";
import { useModeCounts } from "./mode-counts";
import { useFrameStore } from "./store";
import { WorkspaceMenu } from "./workspace-menu";

const BUTTON = "size-7 text-muted-foreground";
const NO_DRAG = { WebkitAppRegion: "no-drag" } as CSSProperties;

function ModeSwitch() {
  const { t } = useT("window");
  const mode = useLitMode();
  const counts = useModeCounts();

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    const buttons = [...event.currentTarget.querySelectorAll("button")];
    const from = buttons.indexOf(event.target as HTMLButtonElement);
    if (from === -1) return;
    event.preventDefault();
    const next = (from + step + buttons.length) % buttons.length;
    buttons[next]!.focus();
    goMode(VISIBLE_WINDOW_MODES[next]!);
  };

  return (
    <div role="group" data-slot="window-modes" aria-label={t(($) => $.modes.label)} onKeyDown={onKeyDown} style={NO_DRAG}>
      <SegmentedToggle<WindowMode | "">
        // No page of a mode in front: none is pressed.
        value={mode ?? ""}
        onChange={(next) => next && goMode(next)}
        // Pressed again, a mode goes to its first page.
        onReselect={() => mode && goMode(mode)}
        equalWidth={false}
        buttonClassName="px-3 py-1 text-label max-[900px]:px-2 max-[900px]:text-caption focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
        options={VISIBLE_WINDOW_MODES.map((id) => {
          const label = t(($) => $.modes[id]);
          const count = counts[id];
          if (id !== "home") {
            return [
              id,
              count ? (
                <>
                  {label}
                  <span
                    aria-label={t(($) => $.modes.count, { count })}
                    className="flex h-4 min-w-4 items-center justify-center rounded-full bg-warning/15 px-1 text-caption leading-none text-warning tabular-nums"
                  >
                    {count > 99 ? "99+" : count}
                  </span>
                </>
              ) : (
                label
              ),
            ] as const;
          }
          return [
            id,
            <>
              <House aria-hidden className="size-3.5" />
              {label}
            </>,
          ] as const;
        })}
      />
    </div>
  );
}

/** Whether something shows on the right of the center, and the button for it. */
export function PanelButton() {
  const { t } = useT("window");
  const { isCompact, open: sideOpen } = useSidebar();
  const panelWidth = useWindowStore((state) => state.panelWidth);
  const room = usePanelRoom(!isCompact && sideOpen);
  const over = isCompact || room < panelWidth;
  const panel = usePanelOpen();
  const sheet = useFrameStore((state) => state.panelSheet);
  const files = useWorkbenchStore((state) => state.panelOpen);
  const beside = useBesideTab() !== null;
  const open = over ? sheet : panel && !files && !beside;
  return (
    <IconButton
      label={open ? t(($) => $.panel.hide) : t(($) => $.panel.show)}
      shortcut={<ActionShortcutKeycaps action="toggleRightSidebar" />}
      tooltipSide="bottom"
      aria-pressed={open}
      className={cn(BUTTON, open && "bg-surface-selected text-foreground")}
      onClick={() => toggleRightPanel(over)}
    >
      <PanelRight className="size-3.5" />
    </IconButton>
  );
}

export function TopBar() {
  const { t } = useT("window");
  const shell = useAppShell();
  const { open, openMobile, isCompact } = useSidebar();
  const { toolbarLeadingInset, hasTitleBarOverlay } = useWindowChrome();
  const sideOpen = isCompact ? openMobile : open;
  const sideLabel = sideOpen ? t(($) => $.side.hide) : t(($) => $.side.show);

  return (
    <header
      data-slot="main-top-bar"
      data-mc="tab-bar"
      data-titlebar-overlay={hasTitleBarOverlay ? "true" : undefined}
      // Equal sides keep the switch in the exact middle of the window.
      className="relative grid h-10 w-full shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2"
      style={{ WebkitAppRegion: "drag" } as CSSProperties}
    >
      <div className="flex min-w-0 items-center gap-1" style={{ paddingLeft: toolbarLeadingInset }}>
        <WorkspaceMenu />
        <div className="flex shrink-0 items-center gap-1" style={NO_DRAG}>
          <IconButton
            label={sideLabel}
            shortcut={<ActionShortcutKeycaps action="toggleSidebar" />}
            tooltipSide="bottom"
            aria-pressed={sideOpen}
            className={cn(BUTTON, sideOpen && "bg-surface-selected text-foreground")}
            onClick={() => shell?.toggleNav()}
          >
            <PanelLeft className="size-3.5" />
          </IconButton>
          <WindowHistoryButtons gapClassName="gap-1" />
        </div>
      </div>
      <ModeSwitch />
      <div className="flex min-w-0 items-center justify-end gap-1 pr-3">
        <IconButton
          label={t(($) => $.search)}
          shortcut={<ActionShortcutKeycaps action="openSearch" />}
          tooltipSide="bottom"
          className={BUTTON}
          style={NO_DRAG}
          onClick={() => useSearchStore.getState().toggle()}
        >
          <Search className="size-3.5" />
        </IconButton>
        <WorkbenchControls className="ml-0 pr-0" />
        <div style={NO_DRAG}>
          <PanelButton />
        </div>
      </div>
    </header>
  );
}
