// Opening workbench tabs. Files share one route, so the tab store cannot tell
// two of them apart; everything else is deduplicated by the store itself.

import { splitTabUrl, useTabStore } from "@/stores/tab-store";
import { allTabs } from "@/stores/project-tabs";
import { isLocalHost, parseAddress } from "../browser/browser-url";

export interface FileTarget {
  root: string;
  path: string;
  /** Branch or commit the file is read from. Empty means the file on disk. */
  ref?: string;
  line?: number;
}

const isFileUrl = (url: string) => splitTabUrl(url).pathname.split("/")[2] === "file";

function activeGroup() {
  const { activeWorkspaceSlug, byWorkspace } = useTabStore.getState();
  const group = activeWorkspaceSlug ? byWorkspace[activeWorkspaceSlug] : undefined;
  return activeWorkspaceSlug && group ? { slug: activeWorkspaceSlug, group } : null;
}

export function fileUrl(slug: string, { root, path, ref, line }: FileTarget): string {
  const query = new URLSearchParams({ root, path });
  if (ref) query.set("ref", ref);
  if (line) query.set("line", String(line));
  return `/${slug}/file?${query}`;
}

function sameFile(url: string, target: FileTarget): boolean {
  if (!isFileUrl(url)) return false;
  const query = new URLSearchParams(splitTabUrl(url).suffix);
  return (
    query.get("root") === target.root &&
    query.get("path") === target.path &&
    (query.get("ref") ?? "") === (target.ref ?? "")
  );
}

/**
 * Show a file: in the tab that already has it, else in the file tab in front,
 * else in a new one. `newTab` always keeps what is on screen.
 */
export function openFile(target: FileTarget, { newTab = false } = {}): void {
  const active = activeGroup();
  if (!active) return;
  const { slug, group } = active;
  const store = useTabStore.getState();
  const url = fileUrl(slug, target);
  const open = group.tabs.find((tab) => sameFile(tab.url, target));
  if (open) {
    store.setActiveTab(open.id);
    store.navigateActiveSession(url, { replace: true });
    return;
  }
  const front = group.tabs.find((tab) => tab.id === group.activeTabId);
  if (!newTab && front && !front.pinned && isFileUrl(front.url)) {
    store.navigateActiveSession(url);
    return;
  }
  const id = store.addTab(url, "");
  if (id) store.setActiveTab(id);
}

/** The changes of this computer: the second view of Review. */
export function openDiffs(): void {
  const active = activeGroup();
  if (!active) return;
  const store = useTabStore.getState();
  const url = `/${active.slug}/diffs?view=local`;
  const open = active.group.tabs.find((tab) => splitTabUrl(tab.url).pathname === `/${active.slug}/diffs`);
  if (!open) return void store.openTab(url, "", { activate: true });
  store.setActiveTab(open.id);
  store.navigateActiveSession(url, { replace: true });
}

/** What the review of an issue shows: a pull request, or a branch no pull request has yet. */
export interface ReviewTarget {
  /** `owner/name#12`. */
  pull?: string;
  /** A file of it to start at. */
  file?: string;
  /** Agent checkout, and its branch when not the one on disk. */
  work?: string;
  branch?: string;
}

export function reviewUrl(slug: string, issueId: string, target: ReviewTarget = {}): string {
  const query = new URLSearchParams(Object.entries(target).filter(([, value]) => value)).toString();
  return `/${slug}/review/${issueId}${query && `?${query}`}`;
}

/** One tab per issue: another pull request of it opens in the same one. */
export function openReview(issueId: string, target?: ReviewTarget): void {
  const active = activeGroup();
  if (!active) return;
  const { slug, group } = active;
  const store = useTabStore.getState();
  const url = reviewUrl(slug, issueId, target);
  const path = splitTabUrl(url).pathname;
  const open = group.tabs.find((tab) => splitTabUrl(tab.url).pathname === path);
  const id = open?.id ?? store.addTab(url, "");
  if (!id) return;
  store.setActiveTab(id);
  if (open && target) store.navigateActiveSession(url, { replace: true });
}

let lastId = 0;
/** Two tabs opened at the same moment are still two. */
const shortId = (prefix: string) => `${prefix}-${(lastId = Math.max(lastId + 1, Date.now())).toString(36)}`;

export function browserUrl(slug: string, tabId: string, url: string, agent = ""): string {
  const query = new URLSearchParams({ ...(url ? { url } : {}), ...(agent ? { agent } : {}) }).toString();
  return `/${slug}/browser/${tabId}${query && `?${query}`}`;
}

/** An agent's page opens behind the tab in front, under the agent's name. */
export function openBrowser(
  url = "",
  tabId = shortId("b"),
  agent = "",
  { background = Boolean(agent), projectId }: { background?: boolean; projectId?: string | null } = {},
): void {
  const active = activeGroup();
  if (!active) return;
  useTabStore.getState().openTab(browserUrl(active.slug, tabId, url, agent), "", { activate: !background, projectId });
}

/** The web page of a tab a person opened. Null for anything else. */
function pageOf(tabUrl: string): string | null {
  const { pathname, suffix } = splitTabUrl(tabUrl);
  if (pathname.split("/")[2] !== "browser") return null;
  const query = new URLSearchParams(suffix);
  return query.get("agent") ? null : query.get("url");
}

/** A tab on this page. For the bare address of a server, one anywhere on it. */
function showsPage(page: string | null, link: string): boolean {
  if (!page) return false;
  if (page === link) return true;
  const { hostname, pathname, search, hash, origin } = new URL(link);
  return isLocalHost(hostname) && pathname === "/" && !search && !hash && URL.parse(page)?.origin === origin;
}

/** Show a link in the browser: in the tab that already has it, else in a new one. */
export function openLink({ url, background = false }: { url: string; background?: boolean }): void {
  const link = parseAddress(url);
  const active = activeGroup();
  if (!active || !link) return;
  const open = active.group.tabs.find((tab) => showsPage(pageOf(tab.url), link));
  if (!open) return openBrowser(link, undefined, "", { background });
  if (!background) useTabStore.getState().setActiveTab(open.id);
}

/** A link to somewhere else: it goes where the person wants links to go. */
export const followLink = (url: string): void => void window.open(url, "_blank", "noopener");

/** One tab of settings is enough: it goes to the page asked for. */
export function openSettings(page: string): void {
  const active = activeGroup();
  if (!active) return;
  const store = useTabStore.getState();
  const url = `/${active.slug}/settings?tab=${page}`;
  const open = active.group.tabs.find((tab) => splitTabUrl(tab.url).pathname === `/${active.slug}/settings`);
  if (!open) return void store.openTab(url, "", { activate: true });
  store.setActiveTab(open.id);
  store.navigateActiveSession(url);
}

export function openTerminal(
  target: { targetId: string; title?: string; cwd?: string },
  termId = shortId("t"),
  { background = false, projectId }: { background?: boolean; projectId?: string | null } = {},
): void {
  const active = activeGroup();
  if (!active) return;
  const query = new URLSearchParams({ target: target.targetId });
  if (target.title) query.set("title", target.title);
  if (target.cwd) query.set("cwd", target.cwd);
  useTabStore.getState().openTab(`/${active.slug}/terminal/${termId}?${query}`, "", { activate: !background, projectId });
}

/** Close the tab showing `/<segment>/<id>`, whichever workspace it is in. */
export function closeTabOf(segment: "browser" | "terminal", id: string): void {
  const store = useTabStore.getState();
  for (const group of Object.values(store.byWorkspace)) {
    const tab = allTabs(group).find((candidate) => {
      const parts = splitTabUrl(candidate.url).pathname.split("/");
      return parts[2] === segment && parts[3] === id;
    });
    if (tab) return store.closeTab(tab.id);
  }
}

/** Every `/<segment>/<id>` a tab shows or can still go back to: its id, and its address. */
export function reachableTabs(segment: "browser" | "terminal"): Map<string, string> {
  const ids = new Map<string, string>();
  for (const group of Object.values(useTabStore.getState().byWorkspace)) {
    for (const tab of allTabs(group)) {
      for (const url of [tab.url, ...tab.history.stack]) {
        const parts = splitTabUrl(url).pathname.split("/");
        if (parts[2] === segment && parts[3]) ids.set(parts[3], url);
      }
    }
  }
  return ids;
}
