// The frame's state as the app sees it: the tab store read through the rules of
// `model`, and the moves made from the top bar and the tab row.

import { useEffect, useState, useSyncExternalStore } from "react";
import { useWindowStore, type WindowMode } from "@multica/core/window";
import { useAppShell } from "@multica/views/layout";
import { currentProjectId } from "@/stores/project-tabs";
import {
  splitTabUrl,
  useActiveGroup,
  useActiveTabUrl,
  useTabStore,
  type Tab,
  type WorkspaceTabGroup,
} from "@/stores/tab-store";
import { useWorkbenchStore } from "../shared/workbench-store";
import { afterBeside, canBeside, modeOfUrl, modeRoot, scopeOf, sideKey } from "./model";
import { BESIDE_WIDTH, useFrameStore } from "./store";

/** True when the page is drawn inside the full window. */
export function useFramed(): boolean {
  const enabled = useWindowStore((state) => state.enabled);
  return Boolean(useAppShell()?.v1Enabled) && enabled;
}

function current(): { slug: string; group: WorkspaceTabGroup; scope: string } | null {
  const { activeWorkspaceSlug: slug, byWorkspace } = useTabStore.getState();
  const group = slug ? byWorkspace[slug] : undefined;
  return slug && group ? { slug, group, scope: scopeOf(slug, currentProjectId(group)) } : null;
}

export function useScope(): string {
  const slug = useTabStore((state) => state.activeWorkspaceSlug);
  const group = useActiveGroup();
  return slug ? scopeOf(slug, currentProjectId(group)) : "";
}

/** The tab shown beside the center, or null. The tab in front is never it. */
export function useBesideTab(): Tab | null {
  const scope = useScope();
  const id = useFrameStore((state) => state.beside[scope]);
  const group = useActiveGroup();
  if (!id || !group || group.activeTabId === id) return null;
  const tab = group.tabs.find((candidate) => candidate.id === id);
  return tab && canBeside(tab.url) ? tab : null;
}

export function useBesideWidth(): number {
  const scope = useScope();
  return useFrameStore((state) => state.besideWidth[scope] ?? BESIDE_WIDTH);
}

/** Never more than two thirds of the room, whatever was dragged in a wider window. */
export const besideWidthCss = (width: number): string => `min(${width}px, 65%)`;

/** Move a tab out of the center. The center takes the tab looked at before it. */
export function putBeside(tabId: string): void {
  const now = current();
  const tab = now?.group.tabs.find((candidate) => candidate.id === tabId);
  if (!now || !tab || !canBeside(tab.url)) return;
  if (now.group.activeTabId === tabId) {
    const next = afterBeside(now.group, tabId);
    const store = useTabStore.getState();
    if (next) store.setActiveTab(next);
    else store.openTab(modeRoot("tasks", now.slug, currentProjectId(now.group)), "", { activate: true });
  }
  useFrameStore.getState().setBeside(now.scope, tabId);
}

export function closeBeside(): void {
  const now = current();
  if (now) useFrameStore.getState().setBeside(now.scope, null);
}

/**
 * Go to a mode: where the person left it in this project, or its first page
 * when already there.
 */
export function goMode(mode: WindowMode): void {
  const now = current();
  if (!now) return;
  const { slug, group, scope } = now;
  const root = modeRoot(mode, slug, currentProjectId(group));
  const front = group.tabs.find((tab) => tab.id === group.activeTabId);
  const frontMode = front ? modeOfUrl(front.url) : null;
  const target = frontMode === mode ? root : (useFrameStore.getState().places[scope]?.[mode] ?? root);
  const path = splitTabUrl(target).pathname;
  const store = useTabStore.getState();
  const open = group.tabs.find((tab) => splitTabUrl(tab.url).pathname === path);
  if (open) {
    store.setActiveTab(open.id);
    if (open.url !== target) store.navigateActiveSession(target, { replace: true });
  } else if (front && !front.pinned && frontMode) {
    // A page of the workspace gives way to another; a terminal or a file stays.
    store.navigateActiveSession(target);
  } else {
    store.openTab(target, "", { activate: true });
  }
}

/** Keep, for each mode of each project, the page the person was on. */
export function useModeMemory(): void {
  const url = useActiveTabUrl();
  const scope = useScope();
  useEffect(() => {
    const mode = url ? modeOfUrl(url) : null;
    if (mode && scope) useFrameStore.getState().rememberPlace(scope, mode, url!);
  }, [url, scope]);
}

/** Looking at the tab that was beside brings it back to the center. */
export function useBesideReturn(): void {
  const scope = useScope();
  const activeId = useActiveGroup()?.activeTabId;
  useEffect(() => {
    const store = useFrameStore.getState();
    if (activeId && store.beside[scope] === activeId) store.setBeside(scope, null);
  }, [activeId, scope]);
}

/** Widths in which the side list would leave the center too little room. */
const CRAMPED = "(min-width: 901px) and (max-width: 1023px)";
const cramped = () => window.matchMedia?.(CRAMPED).matches ?? false;

function watchCramped(onChange: () => void): () => void {
  const media = window.matchMedia?.(CRAMPED);
  media?.addEventListener("change", onChange);
  return () => media?.removeEventListener("change", onChange);
}

/**
 * Whether the side list is open, and how to change it. The choice is kept per
 * mode. With something beside, or little room, it starts closed and what is
 * done to it is not kept.
 */
export function useSideList(): [boolean, (open: boolean) => void] {
  const url = useActiveTabUrl() ?? "";
  const key = sideKey(url);
  const kept = useFrameStore((state) => state.side[key]);
  const beside = useBesideTab() !== null;
  const narrow = useSyncExternalStore(watchCramped, cramped);
  const [passing, setPassing] = useState(false);
  useEffect(() => {
    if (!beside) setPassing(false);
  }, [beside]);
  const usual = kept ?? key !== "board";
  const open = narrow || beside ? passing : usual;
  const setOpen = (next: boolean) => {
    // Asked at the moment of the change: the shell closes it on the way into a
    // narrow window, before the width is rendered.
    if (cramped() || beside) setPassing(next);
    else if (next !== usual) useFrameStore.getState().setSide(key, next);
  };
  return [open, setOpen];
}

/** Show or hide what is on the right of the center. */
export function toggleRightPanel(compact: boolean): void {
  if (compact) {
    const { panelSheet, setPanelSheet } = useFrameStore.getState();
    setPanelSheet(!panelSheet);
    return;
  }
  const files = useWorkbenchStore.getState();
  const { panelOpen, setPanelOpen } = useWindowStore.getState();
  if (files.panelOpen) {
    // The files sit where the panel does: closing them shows it.
    files.togglePanel();
    setPanelOpen(true);
    return;
  }
  setPanelOpen(!panelOpen);
}
