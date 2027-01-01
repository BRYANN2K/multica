// The keys of the full window: Cmd+W closes the tool that has the keyboard and
// never a page; Ctrl+1 to Ctrl+5 are the modes; the number keys of the system
// pick a tool of the strip.

import { useEffect } from "react";
import { VISIBLE_WINDOW_MODES } from "@multica/core/window";
import type { TabSelectionShortcutKey } from "../../../../shared/main-renderer-messages";
import { homeLeads } from "@/stores/home-url";
import { useTabStore } from "@/stores/tab-store";
import { isToolUrl } from "@/stores/window-tabs";
import { useWindowOverlayStore } from "@/stores/window-overlay-store";
import { goMode } from "./frame";
import { scopeOf } from "./model";
import { useFrameStore } from "./store";

function front() {
  const { activeWorkspaceSlug: slug, byWorkspace } = useTabStore.getState();
  const group = slug ? byWorkspace[slug] : undefined;
  return slug && group ? { slug, group } : null;
}

/** With no tool to close, nothing happens: a page is never closed behind one's back. */
export function closeFocusedTool(): void {
  const now = front();
  if (!now || useWindowOverlayStore.getState().overlay) return;
  const { closeTab } = useTabStore.getState();
  const beside = useFrameStore.getState().beside[scopeOf(now.slug, now.group.projectId ?? null)];
  if (beside && document.activeElement?.closest("[data-beside-pane]")) return closeTab(beside);
  const tab = now.group.tabs.find((candidate) => candidate.id === now.group.activeTabId);
  if (tab && isToolUrl(tab.url)) closeTab(tab.id);
}

/**
 * The number accelerators of the main process, in the full window. Off macOS
 * they arrive with Ctrl, so the first five are the modes.
 */
export function selectInWindow(key: TabSelectionShortcutKey): boolean {
  if (!homeLeads()) return false;
  if (window.desktopAPI.appInfo.os !== "macos" && key <= VISIBLE_WINDOW_MODES.length) {
    goMode(VISIBLE_WINDOW_MODES[key - 1]!);
    return true;
  }
  const now = front();
  if (!now) return true;
  const projectId = now.group.projectId ?? null;
  const tools = now.group.tabs.filter((tab) => isToolUrl(tab.url) && (tab.projectId ?? null) === projectId);
  const tab = key === 9 ? tools.at(-1) : tools[key - 1];
  if (tab) useTabStore.getState().setActiveTab(tab.id);
  return true;
}

/** On macOS, Ctrl and a number reach the page, not the main process. */
export function useModeKeys(): void {
  useEffect(() => {
    if (window.desktopAPI.appInfo.os !== "macos") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      // By position, so layouts that need Shift for digits work too.
      const digit = /^Digit([1-9])$/.exec(event.code)?.[1];
      const mode = digit ? VISIBLE_WINDOW_MODES[Number(digit) - 1] : undefined;
      if (!mode || useWindowOverlayStore.getState().overlay) return;
      event.preventDefault();
      event.stopPropagation();
      goMode(mode);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);
}
