// Every open browser tab, kept alive over the tab area. A page would lose its
// state, its login and the agent driving it if it were unmounted with its tab,
// so the ones in the background are only made invisible.
//
// In the symmetric 2-pane window, BrowserHost measures `[data-pane-body="left"]`
// and `[data-pane-body="right"]` relative to `[data-pane-stage]` via ResizeObserver
// so a browser webview sits cleanly under either pane's tab bar and moves between
// left and right panes without ever unmounting or reloading.

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { allTabs } from "@/stores/project-tabs";
import { splitTabUrl, useTabStore, type WorkspaceTabGroup } from "@/stores/tab-store";
import { InBeside, ToolTab } from "../window/beside-button";
import { BrowserOverlay, keepAddress } from "../studio/browser-overlay";
import { useSlotStyle } from "../studio/slot-rect";
import { useStudioPage } from "../studio/store";
import { besideWidthCss, useBesideTab, useBesideWidth, useFramed } from "../window/frame";
import { useAgentPages } from "./agent-pages";
import { BrowserView } from "./browser-view";

interface OpenBrowser {
  id: string;
  url: string;
  /** The project its tool was opened in. */
  projectId?: string | null;
  /** The tab that holds it. */
  sessionId?: string;
}

interface SlotRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

function browserOf(url: string): OpenBrowser | null {
  const { pathname, suffix } = splitTabUrl(url);
  const [, , segment, id] = pathname.split("/");
  if (segment !== "browser" || !id) return null;
  return { id, url: new URLSearchParams(suffix).get("url") ?? "" };
}

function openBrowsers(byWorkspace: Record<string, WorkspaceTabGroup>): Map<string, OpenBrowser> {
  const open = new Map<string, OpenBrowser>();
  for (const group of Object.values(byWorkspace)) {
    for (const tab of allTabs(group)) {
      // A tab that moved on can still come back to its page.
      for (const url of [...tab.history.stack, tab.url]) {
        const browser = browserOf(url);
        if (browser) open.set(browser.id, { ...browser, projectId: tab.projectId, sessionId: tab.id });
      }
    }
  }
  return open;
}

function measureRelative(stage: Element, body: Element | null): SlotRect | null {
  if (!body) return null;
  const s = stage.getBoundingClientRect();
  const b = body.getBoundingClientRect();
  if (b.width < 2 || b.height < 2) return null;
  return {
    left: Math.round(b.left - s.left),
    top: Math.round(b.top - s.top),
    width: Math.round(b.width),
    height: Math.round(b.height),
  };
}

function usePaneRects(enabled: boolean, depsKey: string): { left: SlotRect | null; right: SlotRect | null } {
  const [rects, setRects] = useState<{ left: SlotRect | null; right: SlotRect | null }>({ left: null, right: null });

  useEffect(() => {
    if (!enabled) {
      setRects({ left: null, right: null });
      return;
    }
    const update = () => {
      const stage = document.querySelector("[data-pane-stage]");
      if (!stage) return;
      const left = measureRelative(stage, stage.querySelector('[data-pane-body="left"]'));
      const right = measureRelative(stage, stage.querySelector('[data-pane-body="right"]'));
      setRects((prev) => {
        const same = (a: SlotRect | null, b: SlotRect | null) =>
          a === b || (Boolean(a && b) && a!.left === b!.left && a!.top === b!.top && a!.width === b!.width && a!.height === b!.height);
        return same(prev.left, left) && same(prev.right, right) ? prev : { left, right };
      });
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    const stage = document.querySelector("[data-pane-stage]");
    if (stage) {
      observer.observe(stage);
      const lb = stage.querySelector('[data-pane-body="left"]');
      const rb = stage.querySelector('[data-pane-body="right"]');
      if (lb) observer.observe(lb);
      if (rb) observer.observe(rb);
    }
    // The pane on the right slides in, which moves it without resizing it.
    stage?.addEventListener("animationend", update);
    return () => {
      observer.disconnect();
      stage?.removeEventListener("animationend", update);
    };
  }, [enabled, depsKey]);

  return rects;
}

function rectToStyle(rect: SlotRect): CSSProperties {
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
    right: "auto",
    bottom: "auto",
  };
}

export function BrowserHost() {
  const byWorkspace = useTabStore((state) => state.byWorkspace);
  const slug = useTabStore((state) => state.activeWorkspaceSlug);
  const open = useMemo(() => openBrowsers(byWorkspace), [byWorkspace]);
  const group = slug ? byWorkspace[slug] : undefined;
  const front = group?.tabs.find((tab) => tab.id === group.activeTabId);
  const activeId = front ? (browserOf(front.url)?.id ?? null) : null;

  const pages = useAgentPages((state) => state.pages);
  const framed = useFramed();
  const besideTab = useBesideTab();
  const rawWidth = useBesideWidth();
  const width = besideWidthCss(rawWidth);
  const beside = framed ? besideTab : null;
  const besideId = beside ? (browserOf(beside.url)?.id ?? null) : null;
  const rects = usePaneRects(framed && Boolean(activeId || besideId), `${activeId ?? ""}|${besideId ?? ""}|${rawWidth}`);

  // Tabs restored at launch load when they are first shown, not all at once.
  const visited = useRef(new Set<string>());
  if (activeId) visited.current.add(activeId);
  if (besideId) visited.current.add(besideId);
  // A third place: inside the Studio page, where the viewer is.
  const slot = useStudioPage((state) => state.slot);
  const slotStyle = useSlotStyle(slot?.element ?? null);
  const placedId = slot && slot.browserId !== besideId && slot.browserId !== activeId ? slot.browserId : null;
  if (placedId) visited.current.add(placedId);

  return [...open.values()]
    .filter((browser) => visited.current.has(browser.id) || pages[browser.id])
    .map((browser) => {
      const active = browser.id === activeId;
      const aside = browser.id === besideId;
      const placed = browser.id === placedId && slotStyle !== null;
      let split: CSSProperties | undefined;
      if (aside) {
        split = rects.right ? rectToStyle(rects.right) : { left: "auto", width };
      } else if (active) {
        split = rects.left ? rectToStyle(rects.left) : beside ? { right: `calc(${width} + 8px)` } : undefined;
      }
      if (placed) split = slotStyle;
      return (
        <InBeside.Provider key={browser.id} value={aside}>
        <ToolTab.Provider value={browser.sessionId ?? null}>
          <BrowserView
            tabId={browser.id}
            initialUrl={browser.url}
            projectId={browser.projectId}
            active={active}
            beside={aside}
            alone={activeId === null}
            split={split}
            placed={placed}
            onAddress={placed ? (url) => keepAddress(browser.id, url) : undefined}
            overlay={placed ? (notes) => <BrowserOverlay issueId={slot!.issueId} notes={notes} /> : undefined}
          />
        </ToolTab.Provider>
        </InBeside.Provider>
      );
    });
}
