// The right column: the panel that follows the center, closed until asked for
// and never following from one page to the next. The files take its place when
// open, and so does what was put beside. A sheet in a narrow window.
//
// A task has one column, its page's own: nothing is drawn here, and the window's
// button opens that one.

import { useEffect } from "react";
import { useColumnStore } from "@multica/core/panel";
import { useWindowStore } from "@multica/core/window";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@multica/ui/components/ui/sheet";
import { useSidebar } from "@multica/ui/components/ui/sidebar";
import { isEditableShortcutTarget, shortcutMatchesEvent, useShortcut } from "@multica/core/shortcuts";
import { useT } from "@multica/views/i18n";
import { useWindowHost, type WindowHost } from "@multica/views/window";
import { PAGE_SHOWS, PanelTicketsProvider, RightPanel, useTaskColumn } from "@multica/views/panel";
import { splitTabUrl, useActiveTabUrl } from "@/stores/tab-store";
import { useWorkbenchStore } from "../shared/workbench-store";
import { ResizeHandle } from "../shared/resize-handle";
import { useIssueTickets } from "../tickets/use-issue-tickets";
import { toggleRightPanel, useBesideTab, usePanelOpen, usePanelRoom } from "./frame";
import { modeOfUrl } from "./model";
import { useFrameStore } from "./store";

const PANEL_WIDTH = 384;
const card = "flex h-full min-h-0 flex-col overflow-hidden rounded-page bg-page-canvas shadow-page ring-hairline ring-page-border";

/**
 * The right sidebar shortcut. A page with a sidebar of its own takes it first,
 * on the document; this listens after it, on the window.
 */
function useRightPanelShortcut(compact: boolean) {
  const shortcut = useShortcut("toggleRightSidebar");
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || !shortcutMatchesEvent(shortcut, event)) return;
      if (isEditableShortcutTarget(event.target)) return;
      event.preventDefault();
      toggleRightPanel(compact);
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [shortcut, compact]);
}

/**
 * The window's button and shortcut say open or shut in the window's own two
 * places. On a task they are told what the task's column is, and what they are
 * asked is passed back to it.
 */
function useTaskButton(onTask: boolean) {
  const { visible, setVisible } = useTaskColumn();
  useEffect(() => {
    if (!onTask) return;
    const panel = useWindowStore.getState();
    if (panel.panelOpen !== visible) panel.setPanelOpen(visible);
    const sheet = useFrameStore.getState();
    if (sheet.panelSheet !== visible) sheet.setPanelSheet(visible);
    const stopPanel = useWindowStore.subscribe((now, before) => {
      if (now.panelOpen !== before.panelOpen && now.panelOpen !== visible) setVisible(now.panelOpen);
    });
    const stopSheet = useFrameStore.subscribe((now, before) => {
      if (now.panelSheet !== before.panelSheet && now.panelSheet !== visible) setVisible(now.panelSheet);
    });
    return () => {
      stopPanel();
      stopSheet();
    };
  }, [onTask, visible, setVisible]);
}

/** Off a task, each page starts with the column closed. */
function useClosedOnArrival(path: string, onTask: boolean) {
  useEffect(() => {
    useColumnStore.getState().setOverOpen(false);
    if (onTask) return;
    useWindowStore.getState().setPanelOpen(false);
    useFrameStore.getState().setHomePanel(false);
    useFrameStore.getState().setPanelSheet(false);
  }, [path, onTask]);
}

/** Pilot and the factory already show some of what the usual view says. */
function Panel({ host, url }: { host: WindowHost; url: string }) {
  const mode = modeOfUrl(url);
  return (
    <PanelTicketsProvider value={useIssueTickets}>
      <RightPanel place={host.place} skip={mode === "pilot" || mode === "tasks" ? PAGE_SHOWS : undefined} />
    </PanelTicketsProvider>
  );
}

export function RightColumn() {
  const { t } = useT("window");
  const { isCompact, open: sideOpen } = useSidebar();
  const host = useWindowHost();
  const open = usePanelOpen();
  const width = useWindowStore((state) => state.panelWidth);
  const setWidth = useWindowStore((state) => state.setPanelWidth);
  const sheet = useFrameStore((state) => state.panelSheet);
  const setSheet = useFrameStore((state) => state.setPanelSheet);
  const files = useWorkbenchStore((state) => state.panelOpen);
  const beside = useBesideTab() !== null;
  const url = useActiveTabUrl() ?? "";
  // The review of a task is about it too, and is not its page.
  const onTask = host?.place.kind === "issue" && splitTabUrl(url).pathname.split("/")[2] === "issues";
  const room = usePanelRoom(!isCompact && sideOpen);
  // No room beside the center: the panel comes over it when asked for.
  const over = isCompact || room < width;
  useRightPanelShortcut(over);
  useClosedOnArrival(splitTabUrl(url).pathname, onTask);
  useTaskButton(onTask);

  if (!host || onTask) return null;
  if (over) {
    return (
      <Sheet open={sheet} onOpenChange={setSheet}>
        <SheetContent side="right" showCloseButton={false} className="w-96 max-w-[calc(100vw-3rem)] gap-0 overflow-y-auto">
          <SheetHeader className="sr-only">
            <SheetTitle>{t(($) => $.panel.label)}</SheetTitle>
            <SheetDescription>{t(($) => $.panel.description)}</SheetDescription>
          </SheetHeader>
          <Panel host={host} url={url} />
        </SheetContent>
      </Sheet>
    );
  }
  if (!open || files || beside) return null;
  return (
    <aside
      data-slot="window-panel"
      aria-label={t(($) => $.panel.label)}
      className="relative shrink-0 pl-2 duration-200 ease-ui-out motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-4"
      style={{ width }}
    >
      <ResizeHandle
        label={t(($) => $.panel.resize)}
        edge="left"
        width={width}
        min={280}
        max={Math.min(640, room)}
        initial={PANEL_WIDTH}
        onResize={setWidth}
      />
      <div data-window-pane className={card}>
        <Panel host={host} url={url} />
      </div>
    </aside>
  );
}
