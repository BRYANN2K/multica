// The right column: the panel that follows the center. The files take its place
// when open, and so does what was put beside. A sheet in a narrow window.

import { useEffect } from "react";
import { useWindowStore } from "@multica/core/window";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@multica/ui/components/ui/sheet";
import { useSidebar } from "@multica/ui/components/ui/sidebar";
import { isEditableShortcutTarget, shortcutMatchesEvent, useShortcut } from "@multica/core/shortcuts";
import { useT } from "@multica/views/i18n";
import { useWindowHost, type WindowHost } from "@multica/views/window";
import { PanelTicketsProvider, RightPanel } from "@multica/views/panel";
import { useActiveTabUrl } from "@/stores/tab-store";
import { useWorkbenchStore } from "../shared/workbench-store";
import { ResizeHandle } from "../shared/resize-handle";
import { useIssueTickets } from "../tickets/use-issue-tickets";
import { toggleRightPanel, useBesideTab, usePanelOpen, usePanelRoom } from "./frame";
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

function Panel({ host }: { host: WindowHost }) {
  return (
    <PanelTicketsProvider value={useIssueTickets}>
      <RightPanel place={host.place} />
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
  const url = useActiveTabUrl();
  const room = usePanelRoom(!isCompact && sideOpen);
  // No room beside the center: the panel comes over it when asked for.
  const over = isCompact || room < width;
  useRightPanelShortcut(over);

  useEffect(() => setSheet(false), [url, setSheet]);

  if (!host) return null;
  if (over) {
    return (
      <Sheet open={sheet} onOpenChange={setSheet}>
        <SheetContent side="right" showCloseButton={false} className="w-96 max-w-[calc(100vw-3rem)] gap-0 overflow-y-auto">
          <SheetHeader className="sr-only">
            <SheetTitle>{t(($) => $.panel.label)}</SheetTitle>
            <SheetDescription>{t(($) => $.panel.description)}</SheetDescription>
          </SheetHeader>
          <Panel host={host} />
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
        <Panel host={host} />
      </div>
    </aside>
  );
}
