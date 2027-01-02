// The frame's state as the app sees it: the tab store read through the rules of
// `model`, and the moves made from the top bar and the tool strip.

import { useCallback, useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { chatSessionsOptions } from "@multica/core/chat/queries";
import { useCanonicalIssue } from "@multica/core/issues/canonical-id";
import { issueDetailOptions } from "@multica/core/issues/queries";
import { isV1SettingsPath } from "@multica/core/navigation";
import { paths, useCurrentWorkspace } from "@multica/core/paths";
import { usePlaceStore, useWindowStore, type WindowMode } from "@multica/core/window";
import { useAppShell } from "@multica/views/layout";
import { isHomeUrl } from "@/stores/home-url";
import {
  splitTabUrl,
  useActiveGroup,
  useActiveTabUrl,
  useTabStore,
  type Tab,
  type WorkspaceTabGroup,
} from "@/stores/tab-store";
import { isToolUrl, pageSessionOf } from "@/stores/window-tabs";
import { useWorkbenchStore } from "../shared/workbench-store";
import { goHome } from "./home";
import { afterBeside, canBeside, filterProjectOf, issueRefOf, modeOfUrl, modeRoot, scopeOf, sideKey } from "./model";
import { BESIDE_WIDTH, useFrameStore } from "./store";

/** True when the page is drawn inside the full window. */
export function useFramed(): boolean {
  const enabled = useWindowStore((state) => state.enabled);
  return Boolean(useAppShell()?.v1Enabled) && enabled;
}

function current(): { slug: string; group: WorkspaceTabGroup; scope: string } | null {
  const { activeWorkspaceSlug: slug, byWorkspace } = useTabStore.getState();
  const group = slug ? byWorkspace[slug] : undefined;
  return slug && group ? { slug, group, scope: scopeOf(slug, group.projectId ?? null) } : null;
}

export function useScope(): string {
  const slug = useTabStore((state) => state.activeWorkspaceSlug);
  const projectId = useTabStore((state) => (slug ? (state.byWorkspace[slug]?.projectId ?? null) : null));
  return slug ? scopeOf(slug, projectId) : "";
}

/** The value it had when `held` began, for as long as it lasts. */
function useHeld<T>(value: T, held: boolean): T {
  const [kept, setKept] = useState(value);
  if (!held && kept !== value) setKept(value);
  return held ? kept : value;
}

/**
 * Whether the frame is laid out for the home. The first message turns its
 * address into a chat's while the place is still being left: the sides do not
 * move until the app lands.
 */
export function useOnHome(): boolean {
  const home = isHomeUrl(useActiveTabUrl() ?? "");
  const leaving = usePlaceStore((state) => state.phase === "leaving");
  return useHeld(home, leaving);
}

/** The files panel closes on the way to another mode, and comes back with the one it was open in. */
export function useModeFiles(framed: boolean): void {
  const onHome = useOnHome();
  const lit = useLitMode();
  const key = onHome ? "home" : (lit ?? "page");
  useLayoutEffect(() => {
    if (!framed) return;
    const { filesAt, files, moveFiles } = useFrameStore.getState();
    if (filesAt === key) return;
    const workbench = useWorkbenchStore.getState();
    // The first time there is nothing to leave: the panel stays as it is.
    const open = filesAt ? (files[key] ?? false) : workbench.panelOpen;
    moveFiles(key, workbench.panelOpen);
    if (workbench.panelOpen !== open) workbench.togglePanel();
  }, [framed, key]);
}

/** Whether the right panel was left open, here. */
export function usePanelOpen(): boolean {
  const onHome = useOnHome();
  const home = useFrameStore((state) => state.homePanel);
  const usual = useWindowStore((state) => state.panelOpen);
  return onHome ? home : usual;
}

/** All open tabs living in the right pane for the active project scope. */
export function useBesideTabs(): Tab[] {
  const scope = useScope();
  const ids = useFrameStore((state) => state.besideTabs[scope]);
  const single = useFrameStore((state) => state.beside[scope]);
  const group = useActiveGroup();
  const onHome = useOnHome();
  if (onHome || !group) return [];
  const list = ids && ids.length > 0 ? ids : single ? [single] : [];
  return list
    .filter((id) => id !== group.activeTabId)
    .map((id) => group.tabs.find((candidate) => candidate.id === id))
    .filter((tab): tab is Tab => Boolean(tab && canBeside(tab.url)));
}

/** All open tabs living in the left pane for the active project scope. */
export function useLeftTabs(): Tab[] {
  const scope = useScope();
  const ids = useFrameStore((state) => state.besideTabs[scope]);
  const single = useFrameStore((state) => state.beside[scope]);
  const group = useActiveGroup();
  if (!group) return [];
  const rightSet = new Set(ids && ids.length > 0 ? ids : single ? [single] : []);
  const projectId = group.projectId ?? null;
  return group.tabs.filter((tab) => {
    if (rightSet.has(tab.id) && tab.id !== group.activeTabId) return false;
    if (isToolUrl(tab.url)) return (tab.projectId ?? null) === projectId;
    return true;
  });
}

/** The active tab shown beside the center, or null. The tab in front is never it. */
export function useBesideTab(): Tab | null {
  const scope = useScope();
  const id = useFrameStore((state) => state.beside[scope]);
  const tabs = useBesideTabs();
  if (tabs.length === 0) return null;
  return tabs.find((candidate) => candidate.id === id) ?? tabs[0] ?? null;
}

export function useBesideWidth(): number {
  const scope = useScope();
  return useFrameStore((state) => state.besideWidth[scope] ?? BESIDE_WIDTH);
}

/** The least room the middle of the window is left with. */
const MIDDLE_MIN = 560;
/** The side list and the margins around the panes, as they are drawn. */
const SIDE_WIDTH = 292;
const GUTTERS = 16;

/** Never so wide that the middle goes under its least, whatever was dragged in a wider window. */
export const besideWidthCss = (width: number): string => `min(${width}px, max(320px, 100% - ${MIDDLE_MIN}px))`;

function watchWidth(onChange: () => void): () => void {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

/**
 * How wide the panel on the right may be, drawn beside the center. Under its
 * own width it does not fit: it then comes over the page on demand.
 */
export function usePanelRoom(sideOpen: boolean): number {
  const width = useSyncExternalStore(watchWidth, () => window.innerWidth);
  // The Studio frame has no side list and no margins.
  const studio = useWindowStore((state) => state.frame === "studio");
  if (studio) return width - MIDDLE_MIN;
  return width - (sideOpen ? SIDE_WIDTH : 0) - GUTTERS - MIDDLE_MIN;
}

/** Move a tab into the right pane. The left pane takes another open tab if it was active. */
export function putBeside(tabId: string, beforeTabId?: string | null): void {
  const now = current();
  const tab = now?.group.tabs.find((candidate) => candidate.id === tabId);
  if (!now || !tab || !canBeside(tab.url)) return;
  if (now.group.activeTabId === tabId) {
    const rightIds = new Set(useFrameStore.getState().besideTabs[now.scope] ?? []);
    const leftPool = {
      tabs: now.group.tabs.filter((candidate) => !rightIds.has(candidate.id)),
      recentTabIds: now.group.recentTabIds,
    };
    const next = afterBeside(leftPool, tabId) ?? pageSessionOf(now.group)?.id;
    if (next && next !== tabId) useTabStore.getState().setActiveTab(next);
  }
  useFrameStore.getState().addBesideTab(now.scope, tabId, beforeTabId ?? null);
}

/** Move a single tab from the right pane to the left pane; closes split cleanly if right becomes empty. */
export function moveToLeft(tabId: string): void {
  const now = current();
  if (!now) return;
  useFrameStore.getState().removeBesideTab(now.scope, tabId);
  useTabStore.getState().setActiveTab(tabId);
}

/** Move EVERY tab from the right pane to the left pane and close the split view (Orca-style). */
export function mergeAllLeft(): void {
  const now = current();
  if (!now) return;
  const active = useFrameStore.getState().mergeAllLeft(now.scope);
  if (active && now.group.tabs.some((tab) => tab.id === active)) {
    useTabStore.getState().setActiveTab(active);
  }
}

/** Swap the active left tab and the active right tab across the two panes. */
export function swapPanes(): void {
  const now = current();
  if (!now) return;
  const leftId = now.group.activeTabId;
  const leftTab = now.group.tabs.find((tab) => tab.id === leftId);
  if (!leftTab || !canBeside(leftTab.url)) {
    mergeAllLeft();
    return;
  }
  const oldRight = useFrameStore.getState().swapBesideTab(now.scope, leftId);
  if (oldRight) useTabStore.getState().setActiveTab(oldRight);
}

export function closeBeside(): void {
  const now = current();
  if (now) useFrameStore.getState().setBeside(now.scope, null);
}

/**
 * Go to a mode: where the person left it, or its first page when already
 * there. A tool in front gives way to the mode's page and stays open.
 */
export function goMode(mode: WindowMode): void {
  const now = current();
  if (!now) return;
  const { slug, group, scope } = now;
  if (mode === "home") {
    goHome();
    return;
  }
  const front = group.tabs.find((tab) => tab.id === group.activeTabId);
  const root = modeRoot(mode, slug);
  const there = front && !isToolUrl(front.url) && modeOfUrl(front.url) === mode;
  useTabStore.getState().navigateActiveSession(there ? root : (useFrameStore.getState().places[scope]?.[mode] ?? root));
}

/** The mode lit in the switch: the page's, which a tool in front leaves as it was. */
export function useLitMode(): WindowMode | null {
  const url = useTabStore((state) => {
    const group = state.activeWorkspaceSlug ? state.byWorkspace[state.activeWorkspaceSlug] : undefined;
    const front = group?.tabs.find((tab) => tab.id === group.activeTabId);
    if (!group || !front) return "";
    return isToolUrl(front.url) ? (pageSessionOf(group)?.url ?? "") : front.url;
  });
  return url ? modeOfUrl(url) : null;
}

/** Keep, for each mode, the page the person was on. */
export function useModeMemory(): void {
  const url = useActiveTabUrl();
  const scope = useScope();
  useEffect(() => {
    const mode = url ? modeOfUrl(url) : null;
    // The home has one address: there is nothing to remember of it. The chat
    // with nothing chosen goes to the last discussion by itself.
    if (mode === "talk" && !new URLSearchParams(splitTabUrl(url!).suffix.split("#")[0]).has("session")) return;
    if (mode && mode !== "home" && scope) useFrameStore.getState().rememberPlace(scope, mode, url!);
  }, [url, scope]);
}

/**
 * The project the page is about, told to the tab store: new tools belong to it,
 * and the strip shows its tools. A page about none leaves it as it was.
 */
export function useViewProject(): void {
  const url = useActiveTabUrl() ?? "";
  const wsId = useCurrentWorkspace()?.id ?? "";
  const { pathname, suffix } = splitTabUrl(url);
  const [, , page, id] = pathname.split("/");
  const tool = isToolUrl(url);

  const ref = tool ? null : issueRefOf(url);
  const { canonicalId } = useCanonicalIssue(wsId, ref ?? "");
  const issue = useQuery({ ...issueDetailOptions(wsId, canonicalId ?? ""), enabled: !!wsId && !!canonicalId });
  const sessionId = !tool && page === "chat" ? new URLSearchParams(suffix).get("session") : null;
  const sessions = useQuery({ ...chatSessionsOptions(wsId), enabled: !!wsId && !!sessionId });

  let projectId: string | null | undefined;
  const filtered = tool ? undefined : filterProjectOf(url);
  if (!tool && page === "projects" && id) projectId = id;
  else if (filtered !== undefined) projectId = filtered;
  else if (ref) projectId = issue.data ? (issue.data.project_id ?? null) : undefined;
  else if (sessionId) {
    const session = sessions.data?.find((candidate) => candidate.id === sessionId);
    projectId = session ? (session.project_id ?? null) : undefined;
  }

  useEffect(() => {
    if (projectId !== undefined) useTabStore.getState().setViewProject(projectId);
  }, [url, projectId]);
}

/** Looking at a tab in the left pane that was in the right pane brings it cleanly to the left. */
export function useBesideReturn(): void {
  const scope = useScope();
  const activeId = useActiveGroup()?.activeTabId;
  useEffect(() => {
    const store = useFrameStore.getState();
    const rightIds = store.besideTabs[scope] ?? (store.beside[scope] ? [store.beside[scope]!] : []);
    if (activeId && rightIds.includes(activeId)) store.removeBesideTab(scope, activeId);
  }, [activeId, scope]);
}

/** The settings list and the documents tree, as they are drawn. */
const COLUMN_WIDTH = 240;
/** Widths in which the side list would leave the center too little room. */
const CRAMPED = "(min-width: 901px) and (max-width: 1023px)";
/** The same for a page that already has a column of its own. */
const CRAMPED_BY_COLUMN = `(min-width: 901px) and (max-width: ${SIDE_WIDTH + COLUMN_WIDTH + GUTTERS + MIDDLE_MIN - 1}px)`;
const crampedQuery = (column: boolean) => (column ? CRAMPED_BY_COLUMN : CRAMPED);
const cramped = (column: boolean) => window.matchMedia?.(crampedQuery(column)).matches ?? false;

/** True on a page that draws a second column: settings and their kin, documents. */
function hasColumn(url: string): boolean {
  const { pathname } = splitTabUrl(url);
  const slug = pathname.split("/")[1];
  if (!slug) return false;
  const workspace = paths.workspace(slug);
  return isV1SettingsPath(pathname, workspace) || pathname === workspace.docs() || pathname.startsWith(`${workspace.docs()}/`);
}

/**
 * Whether the side list is open, and how to change it. The choice is kept per
 * mode. With something beside, or little room, it starts closed and what is
 * done to it is not kept. On the home it starts closed too.
 */
export function useSideList(): [boolean, (open: boolean) => void] {
  const url = useActiveTabUrl() ?? "";
  const onHome = useOnHome();
  const key = onHome ? "home" : sideKey(url);
  const kept = useFrameStore((state) => state.side[key]);
  const beside = useBesideTab() !== null;
  const column = hasColumn(url);
  const watch = useCallback(
    (onChange: () => void) => {
      const media = window.matchMedia?.(crampedQuery(column));
      media?.addEventListener("change", onChange);
      return () => media?.removeEventListener("change", onChange);
    },
    [column],
  );
  const narrow = useSyncExternalStore(watch, () => cramped(column));
  const [passing, setPassing] = useState(false);
  useEffect(() => {
    if (!beside) setPassing(false);
  }, [beside]);
  // Opened over a cramped page, it closes again with the next one.
  useEffect(() => {
    if (narrow) setPassing(false);
  }, [url, narrow]);
  const usual = kept ?? key !== "home";
  const leaving = usePlaceStore((state) => state.phase === "leaving");
  const open = useHeld(narrow || beside ? passing : usual, leaving);
  const setOpen = (next: boolean) => {
    // Asked at the moment of the change: the shell closes it on the way into a
    // narrow window, before the width is rendered.
    if (cramped(column) || beside) setPassing(next);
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
  const now = current();
  const front = now?.group.tabs.find((tab) => tab.id === now.group.activeTabId);
  const onHome = isHomeUrl(front?.url ?? "");
  const panelOpen = onHome ? useFrameStore.getState().homePanel : useWindowStore.getState().panelOpen;
  const setPanelOpen = onHome ? useFrameStore.getState().setHomePanel : useWindowStore.getState().setPanelOpen;
  if (files.panelOpen) {
    // The files sit where the panel does: closing them shows it.
    files.togglePanel();
    setPanelOpen(true);
    return;
  }
  setPanelOpen(!panelOpen);
}
