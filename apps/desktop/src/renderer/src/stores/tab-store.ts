import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { arrayMove } from "@dnd-kit/sortable";
import { defaultStorage } from "@multica/core/platform";
import {
  createWindowTabStorage,
  type WindowTabStorage,
} from "./tab-store-storage";
import {
  allTabs,
  currentProjectId,
  dropProject,
  hasTabsOf,
  projectOfUrl,
  swapProject,
  withTabOnScreen,
  type ProjectTabs,
} from "./project-tabs";
import { createSafeId } from "@multica/core/utils";
import { paths, workspaceSlugForPath } from "@multica/core/paths";
import { isIssueUuid } from "@multica/core/issues/canonical-id";
import { homeLeads, homeUrl, isHomeUrl } from "./home-url";
import {
  findTool,
  flattenGroup,
  forgetVisits,
  isToolUrl,
  pageSessionOf,
  recordVisit,
  restoreTrail,
  sessionFor,
  splitGroup,
  toolKey,
  type Trail,
} from "./window-tabs";

// Tab sessions hold serializable URLs, identity, virtual history, and view
// mementos. The coordinator projects the active session onto the single router;
// this store does not operate the router.

/**
 * One captured scroll position.
 *
 * `contentKey` is an optional fingerprint of the rendered content, used by
 * out-of-DOM scroll sources (the sandboxed HTML-attachment iframe — see
 * multica-ai#6405) to invalidate restoration when the content changed
 * (re-upload to the same attachment id). Plain `[data-tab-scroll-root]`
 * containers leave it undefined; identity comparison (undefined ===
 * undefined) means their behavior is unchanged.
 */
export interface ScrollMementoEntry {
  top: number;
  height: number;
  /** Horizontal offset, present only when > 0. */
  left?: number;
  contentKey?: string;
}

export interface TabMemento {
  /**
   * Scroll offsets keyed `${routePathname}::${containerKey}` where the
   * container key is the `data-tab-scroll-root` attribute value ("main"
   * when bare). Scoping by route lets in-tab back/forward restore each
   * route's own offsets and stops same-named containers on different routes
   * from colliding (Linear keys its scroll memory the same way: route +
   * tab). `height` is the container's scrollHeight at capture time, kept
   * for diagnostics and future pre-sizing heuristics.
   */
  scroll: Record<string, ScrollMementoEntry>;
  /**
   * Generic restorable view-state entries, keyed like `scroll`
   * (`${routePathname}::${entryKey}`). The memento's second kind of cargo:
   * state that must survive the active tab's unmount but is not a scroll
   * offset — e.g. "this route's comment-highlight deep link already
   * landed". Unlike scroll these are not captured by DOM scan; views write
   * them through the restoration adapter when the state changes
   * (commitViewState) and read them back at mount.
   */
  view: Record<string, string>;
}

/**
 * Asked before a tab closes. Return false to keep it. Registered by the page
 * preview so a tab with unsent annotations asks first; absent, closing behaves
 * exactly as before.
 */
let tabCloseGuard: ((tabId: string) => boolean) | null = null;

export function setTabCloseGuard(guard: ((tabId: string) => boolean) | null): void {
  tabCloseGuard = guard;
}

export function emptyMemento(): TabMemento {
  return { scroll: {}, view: {} };
}

export function scrollMementoKey(routeKey: string, containerKey: string): string {
  return `${routeKey}::${containerKey}`;
}

/**
 * Upper bound on a tab's view-state entries. View entries are only cleared by
 * the views that own them — a long-lived (persisted) tab could accumulate one entry
 * per notification ever opened in it. Oldest-written entries evict first;
 * losing one merely re-runs a deep-link landing that old. Same bound as the
 * in-session scroll cache (use-issue-detail-scroll-restore).
 */
const VIEW_MEMENTO_MAX_ENTRIES = 100;

export interface TabSession {
  id: string;
  /**
   * Full tab URL (pathname + search + hash). Every tab URL is
   * workspace-scoped: `/{workspaceSlug}/{route}/...`.
   */
  url: string;
  /**
   * Dedup identity: the pathname alone. Search/hash (filters, anchors) are
   * view state and live in `url`/`memento`, NOT in the identity — opening
   * `/slug/issues?filter=a` while `/slug/issues?filter=b` exists focuses
   * the existing tab (RFC §8.2; deliberate semantic change from the old
   * exact-path dedupe).
   */
  resourceKey: string;
  title: string;
  /**
   * Pinned tabs render at the left of the tab bar as icon-only, suppress the
   * X close button, and turn any `navigation.push()` originating in them into
   * an `openInNewTab()` so they stay parked on their original path. Pinning
   * is invariant-preserving: pinned tabs always come before unpinned tabs in
   * a workspace's `tabs` array; `togglePin` / `moveTab` enforce this.
   */
  pinned: boolean;
  /**
   * Virtual per-tab history. The single router never uses its own history
   * (the Coordinator always navigates with replace), so back/forward are
   * session operations: move `index` and project `stack[index]` to `url`.
   */
  history: { stack: string[]; index: number };
  memento: TabMemento;
  /** Full window only: the project a tool belongs to. Null: no project. */
  projectId?: string | null;
  /** Full window only: opened behind, and not looked at yet. */
  unseen?: boolean;
}

/** Back-compat alias — external consumers still say `Tab`. */
export type Tab = TabSession;

export interface WorkspaceTabGroup {
  tabs: TabSession[];
  /** Must be a valid tab.id in `tabs`; the empty-tabs state is transient only. */
  activeTabId: string;
  /**
   * Recently visited resources in this workspace, newest first. Unlike each
   * tab's session history, this list is shared by every tab in the group —
   * the same split browsers make between per-tab Back/Forward and profile
   * browsing history. Entries are resource-deduplicated and bounded.
   */
  browsingHistory: string[];
  /**
   * Last resolved display title for each browsing-history resource key.
   * Kept separately so the URL list stays backward-compatible with v5
   * payloads while cold-start menus can render useful labels before query
   * caches refill.
   */
  browsingHistoryTitles: Record<string, string>;
  /**
   * Previously visited tabs of this group, most recent first. Never contains
   * `activeTabId`, never contains an id that is no longer in `tabs`.
   *
   * This is the group's MRU (most-recently-used) order, and it exists for one
   * question: where do we land when the active tab goes away? Closing a tab
   * returns to the tab you were last looking at (MUL-5665), not to a
   * positional neighbour — opening a detail tab from a list, then closing it,
   * must put you back on that list even when the tab bar appended the new tab
   * far away from it.
   */
  recentTabIds: string[];
  /**
   * Issue UUID → identifier (`MUL-123`), learned when a tab resolves its issue
   * or rewrites its UUID URL to the identifier URL. In-app links still carry the
   * UUID, so without this an open of an issue that already has a tab would
   * miss it and add a second one. Bounded, and persisted so that dedupe
   * still works after a restart.
   */
  issueAliases?: Record<string, string>;
  /** The project `tabs` belong to. Absent or null: the workspace itself. */
  projectId?: string | null;
  /** The open tabs of the projects that are not on screen. See `project-tabs.ts`. */
  otherProjects?: Record<string, ProjectTabs>;
  /** Full window only: its back and forward. See `window-tabs.ts`. */
  trail?: Trail;
}

export interface ClosedTabEntry {
  url: string;
  title: string;
  /** The project it was open in, so it comes back there. */
  projectId?: string;
}

const MAX_CLOSED_TABS_PER_WORKSPACE = 20;

interface TabStore {
  /**
   * The workspace currently visible in the TabBar / TabContent. Null in three
   * cases:
   *   - Fresh install, before any workspace exists or is selected.
   *   - Logged-out state (reset() wipes it).
   *   - Every workspace the user had access to got deleted / revoked.
   * When null, TabContent renders nothing and the WindowOverlay takes over.
   */
  activeWorkspaceSlug: string | null;

  /**
   * Tab groups keyed by workspace slug. Each slug maps to an independent
   * (tabs, activeTabId) pair; switching workspaces swaps the visible set
   * without affecting any other group. Cross-workspace tab leakage is
   * impossible by construction because there is no global tab array.
   */
  byWorkspace: Record<string, WorkspaceTabGroup>;

  /**
   * Bumped by reloadActiveTab. The ActiveTabHost keys its subtree on
   * `${workspaceSlug}:${mountGeneration}` so a bump force-remounts the whole
   * page tree (RFC: reload is a remount, never router.revalidate()).
   * Deliberately NOT persisted.
   */
  mountGeneration: number;
  /**
   * Bumped when a background open (Cmd/middle-click) lands on a tab that
   * already shows the resource. The open must not move the user, so instead
   * of activating that tab the tab bar flashes it. Not persisted; the tab
   * bar clears it once the flash has played, so a later remount or effect
   * re-run cannot replay it.
   */
  tabAttention: { tabId: string; sequence: number } | null;
  /** Drop the attention signal, unless a newer one has replaced it. */
  clearTabAttention: (sequence: number) => void;

  /**
   * Recently closed tabs per workspace, most recently closed last (stack).
   * Deliberately in-memory only (not persisted across app restarts) and
   * scoped per workspace so Cmd/Ctrl+Shift+T never leaks tabs across workspaces.
   */
  closedTabs: Record<string, ClosedTabEntry[]>;
  /** Pop and reopen the most recently closed tab in the active workspace. */
  reopenClosedTab: () => string | null;
  /**
   * Change between the full window, where only tools are tabs, and the former
   * layout, where every page is one. Nothing open is lost either way.
   */
  setWindowed: (windowed: boolean) => void;
  /** Full window: the project the middle is about. New tools belong to it. */
  setViewProject: (projectId: string | null) => void;
  /**
   * Switch to a workspace.
   *   - If the group doesn't exist yet, create it with a single default tab.
   *   - If `openPath` is given, find a tab with that resourceKey and activate
   *     it; otherwise add a new tab and activate it.
   *   - If `openPath` is omitted, restore the group's last active tab
   *     (VSCode / Slack behavior — workspaces resume where you left off).
   */
  switchWorkspace: (slug: string, openPath?: string) => void;
  /**
   * Put the tabs of a project on screen, `null` for the workspace's own. They
   * come back as they were left. A project without any starts on its page.
   * With `openPath`, on that page of it instead.
   */
  showProject: (projectId: string | null, openPath?: string) => void;
  /** Hand a tab to another project, without following it there. */
  moveTabToProject: (tabId: string, projectId: string | null) => void;
  /** A project is gone: its tabs go back to the workspace, except its own page. */
  forgetProject: (projectId: string) => void;
  /**
   * Open-or-activate (dedupes by resourceKey) a tab in the active workspace.
   * `activate` focuses the opened/existing tab in the SAME store write — a
   * separate setActiveTab call would give subscribers (and React) two full
   * passes for one user action.
   */
  openTab: (
    path: string,
    title: string,
    opts?: { activate?: boolean; projectId?: string | null },
  ) => string;
  /** Always creates a new tab (no dedupe) in the active workspace. */
  addTab: (path: string, title: string) => string;
  /**
   * Close a tab. Finds it across all workspaces (callers like the X button
   * only know the tab id, not the owning workspace). If this is the last
   * tab in its workspace, reseed a default tab so the invariant
   * "every live workspace has at least one tab" holds.
   *
   * Closing the ACTIVE tab activates the group's most recently visited
   * surviving tab (`recentTabIds`), falling back to the positional neighbour
   * only when that order is empty.
   */
  closeTab: (tabId: string) => void;
  /** Close every other unpinned tab in the target tab's workspace. */
  closeOtherTabs: (tabId: string) => void;
  /** Close the unpinned tabs after the target tab in its workspace. */
  closeTabsToRight: (tabId: string) => void;
  /**
   * Activate a tab. Finds it across all workspaces. Sets both the owning
   * workspace as active and that group's activeTabId; needed for any code
   * path that "jumps" to a tab belonging to a non-active workspace.
   */
  setActiveTab: (tabId: string) => void;
  /** Patch display metadata of a tab (title-sync). Finds across groups. */
  updateTab: (tabId: string, patch: Partial<Pick<TabSession, "title">>) => void;
  /** Record a resolved tab's issue identity, including restored background tabs. */
  rememberIssueIdentity: (tabId: string, uuid: string, identifier: string) => void;
  /**
   * In-tab navigation: update the active session's url/resourceKey and its
   * virtual history. This is the ONLY way a session's url changes; the
   * Coordinator reconciles the router afterwards.
   */
  navigateActiveSession: (url: string, opts?: { replace?: boolean }) => void;
  /** Session-driven back/forward (there is no router history to pop). */
  goBack: () => void;
  goForward: () => void;
  /** Jump directly to one entry in the active session's virtual history. */
  goToHistoryIndex: (historyIndex: number) => void;
  /**
   * Update captured containers for one route of a tab, preserving entries for
   * unmounted views. A plain container captured at zero on both axes clears
   * its stale offset. External sources retain zero entries with a contentKey
   * so a content change can invalidate a stale positive offset.
   */
  commitScrollMemento: (
    tabId: string,
    routeKey: string,
    entries: Record<string, ScrollMementoEntry>,
  ) => void;
  /**
   * Write (string) or clear (undefined) one generic view-state entry for one
   * route of a tab (views, through the restoration adapter, at the moment
   * the state changes). Unlike scroll there is no capture pass and no
   * per-route REPLACE: each entry's lifecycle is owned by the view that
   * writes it.
   */
  commitViewState: (
    tabId: string,
    routeKey: string,
    entryKey: string,
    value: string | undefined,
  ) => void;
  /**
   * Force-remount the active tab at the same URL: bump mountGeneration.
   * Query invalidation for the current page's scope is handled by the
   * Coordinator (it watches this counter) so this action stays pure state.
   */
  reloadActiveTab: () => void;
  /**
   * Close the active tab. The always-safe escape from a route-level crash:
   * unlike reloadActiveTab (remounts the same crashing URL), closing
   * destroys the crashing session entirely and falls back to the last tab
   * you were on (or a reseeded default if it was the last tab).
   */
  closeActiveTab: () => void;
  /**
   * Reorder within the active workspace's group only. Clamped so a tab can
   * never cross the pinned / unpinned boundary — a drag that would move a
   * pinned tab into the unpinned zone (or vice versa) is dropped at the
   * boundary instead. This keeps the "pinned tabs first" invariant without
   * requiring callers to know about it.
   */
  moveTab: (fromIndex: number, toIndex: number) => void;
  /**
   * Flip a tab's pinned state. Pinning moves it to the end of the pinned
   * zone; unpinning moves it to the start of the unpinned zone. Both
   * preserve the "pinned tabs before unpinned tabs" invariant.
   */
  togglePin: (tabId: string) => void;
  /**
   * After the workspace list arrives/changes (login, realtime delete), drop
   * any tab group whose slug is no longer in `validSlugs`, and repoint
   * `activeWorkspaceSlug` if it pointed at one of the dropped groups.
   */
  validateWorkspaceSlugs: (validSlugs: Set<string>) => void;
  /**
   * Wipe everything. Called from logout so the next user doesn't inherit
   * the prior user's tabs. Zustand persist only writes to localStorage;
   * clearing the storage key alone would leave this live store intact
   * until app restart.
   */
  reset: () => void;
}

// Session identity helpers
//
// A tab's icon is NOT part of this model. It is derived from `tab.url` at
// render time via `routeIconForPath` (@multica/views/layout), which shares the
// route → icon map in `@multica/core/paths` with the sidebar nav — so the two
// surfaces cannot drift, and no stale icon can survive in persisted state.
// Title is likewise not determined here; it comes from document.title.

// URL helpers

/** Split a tab URL into pathname and the search+hash suffix. */
export function splitTabUrl(url: string): { pathname: string; suffix: string } {
  const searchIdx = url.indexOf("?");
  const hashIdx = url.indexOf("#");
  const cut =
    searchIdx === -1
      ? hashIdx
      : hashIdx === -1
        ? searchIdx
        : Math.min(searchIdx, hashIdx);
  if (cut === -1) return { pathname: url, suffix: "" };
  return { pathname: url.slice(0, cut), suffix: url.slice(cut) };
}

export function isIssueDraftPath(url: string): boolean {
  return /^\/[^/]+\/compose\/[^/?#]+$/.test(url);
}

/**
 * Dedup identity of a tab URL: its pathname (search/hash are view state),
 * plus the list it opens — `?view=` names a saved view and `?scope=` a
 * built-in one (My agents' work), so cmd+clicking list B from a tab showing
 * list A must open B, not focus A. A saved view carries its own scope.
 */
export function resourceKeyForUrl(url: string): string {
  const { pathname, suffix } = splitTabUrl(url);
  // Its own identity, so that opening the Chat page never lands on the home.
  if (isHomeUrl(url)) return `${pathname}?home=1`;
  const params = searchParamsOfSuffix(suffix);
  const view = params.get("view");
  if (view) return `${pathname}?view=${encodeURIComponent(view)}`;
  const scope = params.get("scope");
  return scope ? `${pathname}?scope=${encodeURIComponent(scope)}` : pathname;
}

function searchParamsOfSuffix(suffix: string): URLSearchParams {
  if (!suffix.startsWith("?")) return new URLSearchParams();
  const hashIndex = suffix.indexOf("#");
  return new URLSearchParams(hashIndex === -1 ? suffix.slice(1) : suffix.slice(1, hashIndex));
}

/**
 * Dedup identity for the workspace-wide browsing history.
 *
 * Tab sessions intentionally treat search params as view state, but selecting
 * an Inbox row changes the content being viewed without leaving /inbox. Keep
 * those selections distinct in global History while leaving Back/Forward's
 * pathname-based session semantics unchanged.
 */
export function browsingHistoryKeyForUrl(url: string): string {
  return inboxSelectionKeyForUrl(url) ?? resourceKeyForUrl(url);
}

function inboxSelectionKeyForUrl(url: string): string | null {
  const { pathname, suffix } = splitTabUrl(url);
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length !== 2 || segments[1] !== "inbox") return null;

  const selectedKey = searchParamsOfSuffix(suffix).get("issue");
  if (!selectedKey) return null;

  return `${pathname}?issue=${encodeURIComponent(selectedKey)}`;
}

/** Historical aliases are bounded; identities of open tabs are never evicted. */
const MAX_ISSUE_ALIASES = 200;

/** The `{segment}` of a `/{ws}/issues/{segment}[/...]` URL, else null. */
function issueRouteSegment(url: string): string | null {
  const segments = splitTabUrl(url).pathname.split("/");
  return segments[2] === "issues" && segments[3] ? segments[3] : null;
}

/**
 * `key` with a learned issue UUID written as the issue's identifier, so
 * `/ws/issues/{uuid}` and `/ws/issues/MUL-123` dedupe to the same tab.
 */
function canonicalResourceKey(
  key: string,
  aliases: Record<string, string> | undefined,
): string {
  const segment = issueRouteSegment(key);
  if (!segment || !aliases || !isIssueUuid(segment)) return key;
  const identifier = aliases[segment];
  if (!identifier) return key;
  const { pathname, suffix } = splitTabUrl(key);
  const segments = pathname.split("/");
  segments[3] = identifier;
  return `${segments.join("/")}${suffix}`;
}

/** The tab in `group` showing the resource `url` opens, if any. */
function findTabForUrl(
  group: WorkspaceTabGroup,
  url: string,
): TabSession | undefined {
  const aliases = group.issueAliases;
  const key = canonicalResourceKey(resourceKeyForUrl(url), aliases);
  return group.tabs.find(
    (t) => canonicalResourceKey(t.resourceKey, aliases) === key,
  );
}

function limitIssueAliases(
  entries: [string, string][],
  tabs: TabSession[],
): Record<string, string> {
  const openIssues = new Set(tabs.map((tab) => issueRouteSegment(tab.url)));
  let toDrop = Math.max(0, entries.length - MAX_ISSUE_ALIASES);
  return Object.fromEntries(entries.filter(([uuid, identifier]) => {
    if (toDrop > 0 && !openIssues.has(uuid) && !openIssues.has(identifier)) {
      toDrop--;
      return false;
    }
    return true;
  }));
}

/** Resolved tab data and canonical URL replacements both identify an issue. */
function withIssueAlias(
  group: WorkspaceTabGroup,
  uuid: string | null,
  identifier: string | null,
): WorkspaceTabGroup {
  if (!uuid || !identifier) return group;
  if (!isIssueUuid(uuid) || isIssueUuid(identifier)) return group;
  if (group.issueAliases?.[uuid] === identifier) return group;
  const entries = Object.entries(group.issueAliases ?? {}).filter(
    ([key]) => key !== uuid,
  );
  entries.push([uuid, identifier]);
  return {
    ...group,
    issueAliases: limitIssueAliases(entries, group.tabs),
  };
}

/** Persisted aliases are untrusted: keep UUID → identifier string pairs only. */
function normalizeIssueAliases(value: unknown, tabs: TabSession[]): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const entries = Object.entries(value).filter(
    (entry): entry is [string, string] =>
      isIssueUuid(entry[0]) &&
      typeof entry[1] === "string" &&
      entry[1] !== "" &&
      !entry[1].includes("/") &&
      !isIssueUuid(entry[1]),
  );
  return limitIssueAliases(entries, tabs);
}

/**
 * Defensive: catch URLs that don't belong in the tab store, and normalize
 * the ones that do.
 *
 * Rejects:
 *  1. **Transition paths** (`/workspaces/new`, `/invite/...`). These are
 *     pre-workspace flows rendered by the window overlay on desktop, not
 *     tab routes. The navigation adapter normally intercepts these before
 *     they reach the store; this guard catches older persisted state.
 *  2. **Malformed workspace-scoped paths** like a stray `/issues/abc` that
 *     was constructed without the workspace prefix. The router would
 *     interpret `issues` as a workspace slug → NoAccessPage.
 *
 * Normalizes: a bare `/{slug}` (no route segment) becomes `/{slug}/issues` —
 * the workspace's default surface. This replaces the old in-router
 * `<Navigate to="issues">` index redirect (MUL-4741 invariant 1: the router
 * never self-navigates; URLs are normalized before they become sessions).
 *
 * Returns null for rejects (caller decides how to recover — usually by
 * dropping the tab or substituting a default).
 */
export function sanitizeTabPath(path: string, savedGroupSlug?: string): string | null {
  const { pathname, suffix } = splitTabUrl(path);
  const segments = pathname.split("/").filter(Boolean);
  const firstSegment = segments[0] ?? "";
  if (!firstSegment) return null;
  if (!workspaceSlugForPath(path, savedGroupSlug)) {
    // Don't log for known transition paths — these are legitimate inputs
    // at the interception boundary (older persisted state or stale callers).
    const isTransition = path === "/workspaces/new" || path.startsWith("/invite/");
    if (!isTransition) {
      console.warn(
        `[tab-store] tab path "${path}" starts with reserved slug "${firstSegment}" — ` +
          `caller likely forgot the workspace prefix. Dropping.`,
      );
    }
    return null;
  }
  if (segments.length === 1) {
    return `/${firstSegment}/issues${suffix}`;
  }
  return path;
}

// Session factory

function createId(): string {
  return createSafeId();
}

function makeSession(url: string, title: string): TabSession {
  return {
    id: createId(),
    url,
    resourceKey: resourceKeyForUrl(url),
    title,
    pinned: false,
    history: { stack: [url], index: 0 },
    memento: emptyMemento(),
  };
}

/**
 * The saved name of a tab that moves to another address. The one it had names
 * the page it leaves, so it goes with it: the last known name of the new page
 * takes its place, or none, and the tab then says what kind of page it is.
 */
function titleAfterMove(group: WorkspaceTabGroup, current: TabSession, url: string): string {
  const key = browsingHistoryKeyForUrl(url);
  return key === browsingHistoryKeyForUrl(current.url)
    ? current.title
    : (group.browsingHistoryTitles[key] ?? "");
}

/** Index of the first unpinned tab in a group (== pinned count). */
function pinnedBoundary(tabs: TabSession[]): number {
  let i = 0;
  while (i < tabs.length && tabs[i].pinned) i++;
  return i;
}

/** Default entry point for a workspace — its issues list. */
function defaultPathFor(slug: string): string {
  return `/${slug}/issues`;
}

function defaultTabFor(slug: string): TabSession {
  const path = defaultPathFor(slug);
  return makeSession(path, "Issues");
}

/** A web page or a terminal lives in one tab: another cannot step back to it. */
function canGoBackTo(url: string): boolean {
  const segment = splitTabUrl(url).pathname.split("/")[2];
  return segment !== "browser" && segment !== "terminal";
}

const BROWSING_HISTORY_MAX_ENTRIES = 100;

function prependBrowsingHistoryEntry(
  entries: string[],
  url: string,
): string[] {
  if (entries[0] === url) return entries;
  const resourceKey = browsingHistoryKeyForUrl(url);
  return [
    url,
    ...entries.filter(
      (entry) => browsingHistoryKeyForUrl(entry) !== resourceKey,
    ),
  ].slice(0, BROWSING_HISTORY_MAX_ENTRIES);
}

function normalizedBrowsingHistoryTitle(title: unknown): string | undefined {
  if (typeof title !== "string" || title.trim().length === 0) return undefined;
  return title;
}

function sameStringRecord(
  left: Record<string, string>,
  right: Record<string, string>,
): boolean {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every((key) => left[key] === right[key])
  );
}

interface BrowsingVisitOptions {
  replacedUrl?: string;
  title?: string;
}

function withBrowsingVisit(
  group: WorkspaceTabGroup,
  slug: string,
  url: string,
  options: BrowsingVisitOptions = {},
): WorkspaceTabGroup {
  const clean = sanitizeTabPath(url);
  if (!clean || workspaceSlugForPath(clean) !== slug || isIssueDraftPath(clean) || isHomeUrl(clean)) return group;
  const historyKey = browsingHistoryKeyForUrl(clean);
  const replacedHistoryKey = options.replacedUrl
    ? browsingHistoryKeyForUrl(options.replacedUrl)
    : undefined;
  const preserveDistinctInboxVisit =
    options.replacedUrl !== undefined &&
    replacedHistoryKey !== historyKey &&
    (inboxSelectionKeyForUrl(clean) !== null ||
      inboxSelectionKeyForUrl(options.replacedUrl) !== null);
  const previousEntries = replacedHistoryKey && !preserveDistinctInboxVisit
    ? group.browsingHistory.filter(
        (entry) => browsingHistoryKeyForUrl(entry) !== replacedHistoryKey,
      )
    : group.browsingHistory;
  const browsingHistory = prependBrowsingHistoryEntry(
    previousEntries,
    clean,
  );
  const knownTitle =
    normalizedBrowsingHistoryTitle(options.title) ??
    group.browsingHistoryTitles[historyKey] ??
    (replacedHistoryKey
      ? group.browsingHistoryTitles[replacedHistoryKey]
      : undefined);
  const browsingHistoryTitles: Record<string, string> = {};
  for (const entry of browsingHistory) {
    const entryKey = browsingHistoryKeyForUrl(entry);
    const title =
      entryKey === historyKey
        ? knownTitle
        : group.browsingHistoryTitles[entryKey];
    if (title) browsingHistoryTitles[entryKey] = title;
  }
  return browsingHistory === group.browsingHistory &&
    sameStringRecord(browsingHistoryTitles, group.browsingHistoryTitles)
    ? group
    : { ...group, browsingHistory, browsingHistoryTitles };
}

function withActiveSessionVisit(
  group: WorkspaceTabGroup,
  slug: string,
): WorkspaceTabGroup {
  const active = group.tabs.find((tab) => tab.id === group.activeTabId);
  return active ? withBrowsingVisit(group, slug, active.url) : group;
}

function withBrowsingNavigation(
  group: WorkspaceTabGroup,
  slug: string,
  current: TabSession,
  nextUrl: string,
  replace: boolean,
): WorkspaceTabGroup {
  const withOrigin = withBrowsingVisit(group, slug, current.url);
  return withBrowsingVisit(withOrigin, slug, nextUrl, {
    replacedUrl: replace ? current.url : undefined,
  });
}

function withBrowsingHistoryTitle(
  group: WorkspaceTabGroup,
  url: string,
  title: string,
): WorkspaceTabGroup {
  const normalizedTitle = normalizedBrowsingHistoryTitle(title);
  if (!normalizedTitle) return group;
  const historyKey = browsingHistoryKeyForUrl(url);
  if (
    !group.browsingHistory.some(
      (entry) => browsingHistoryKeyForUrl(entry) === historyKey,
    ) ||
    group.browsingHistoryTitles[historyKey] === normalizedTitle
  ) {
    return group;
  }
  return {
    ...group,
    browsingHistoryTitles: {
      ...group.browsingHistoryTitles,
      [historyKey]: normalizedTitle,
    },
  };
}

function normalizeBrowsingHistory(value: unknown, slug: string): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  const seenResources = new Set<string>();
  for (const candidate of value) {
    if (typeof candidate !== "string") continue;
    const clean = sanitizeTabPath(candidate, slug);
    if (!clean || workspaceSlugForPath(clean, slug) !== slug) continue;
    const resourceKey = browsingHistoryKeyForUrl(clean);
    if (seenResources.has(resourceKey)) continue;
    seenResources.add(resourceKey);
    result.push(clean);
    if (result.length === BROWSING_HISTORY_MAX_ENTRIES) break;
  }
  return result;
}

function normalizeBrowsingHistoryTitles(
  value: unknown,
  browsingHistory: string[],
  tabs: TabSession[],
): Record<string, string> {
  const persistedTitles =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  const tabTitles = new Map(
    tabs.flatMap((tab) => {
      const title = normalizedBrowsingHistoryTitle(tab.title);
      return title
        ? [[browsingHistoryKeyForUrl(tab.url), title] as const]
        : [];
    }),
  );
  const result: Record<string, string> = {};
  for (const url of browsingHistory) {
    const historyKey = browsingHistoryKeyForUrl(url);
    const title =
      normalizedBrowsingHistoryTitle(persistedTitles[historyKey]) ??
      tabTitles.get(historyKey);
    if (title) result[historyKey] = title;
  }
  return result;
}

// Group helpers

/**
 * Build a group with its MRU order reconciled against the new (tabs,
 * activeTabId) pair. Every write that changes which tab is active or which
 * tabs exist goes through here, so `recentTabIds` cannot drift from `tabs`.
 *
 * `prev` is the group being replaced: when the active tab changes, the
 * outgoing tab becomes the most recent visit. Pass null when seeding a brand
 * new group (nothing has been visited yet).
 */
function reconcileGroup(
  prev: WorkspaceTabGroup | null,
  tabs: TabSession[],
  activeTabId: string,
): WorkspaceTabGroup {
  const live = new Set(tabs.map((t) => t.id));
  const carried =
    prev && prev.activeTabId !== activeTabId
      ? [prev.activeTabId, ...prev.recentTabIds]
      : (prev?.recentTabIds ?? []);

  const recentTabIds: string[] = [];
  for (const id of carried) {
    if (id === activeTabId) continue;
    if (!live.has(id)) continue; // closed tabs leave the MRU order
    if (recentTabIds.includes(id)) continue;
    recentTabIds.push(id);
  }
  return {
    tabs,
    activeTabId,
    browsingHistory: prev?.browsingHistory ?? [],
    browsingHistoryTitles: prev?.browsingHistoryTitles ?? {},
    recentTabIds,
    issueAliases: prev?.issueAliases ?? {},
    ...((prev?.otherProjects || prev?.projectId) && { projectId: prev.projectId ?? null }),
    ...(prev?.otherProjects && { otherProjects: prev.otherProjects }),
    ...(prev?.trail && { trail: prev.trail }),
  };
}

/**
 * Which tab to activate when the active tab closes: the most recently
 * visited surviving tab. Falls back to the positional neighbour when the MRU
 * order has nothing live left — the tab was never left and returned to, or
 * the group was rehydrated from a build that persisted no MRU order.
 */
function nextActiveAfterClose(
  group: WorkspaceTabGroup,
  nextTabs: TabSession[],
  closedIndex: number,
): string {
  const survivors = new Set(nextTabs.map((t) => t.id));
  const recent = group.recentTabIds.find((id) => survivors.has(id));
  if (recent) return recent;
  return nextTabs[Math.min(closedIndex, nextTabs.length - 1)].id;
}

/**
 * Find a tab in any workspace and any project. `group` is the group with that
 * tab's project on screen; write it through `back` to leave the screen alone.
 */
function findTabLocation(
  byWorkspace: Record<string, WorkspaceTabGroup>,
  tabId: string,
) {
  for (const slug of Object.keys(byWorkspace)) {
    const hit = withTabOnScreen(byWorkspace[slug], tabId);
    if (hit) return { slug, ...hit };
  }
  return null;
}

function closedEntry(group: WorkspaceTabGroup, tab: TabSession): ClosedTabEntry {
  const projectId = tab.projectId !== undefined ? tab.projectId : group.projectId;
  return { url: tab.url, title: tab.title, ...(projectId && { projectId }) };
}

function appendClosedTabs(
  closedTabs: Record<string, ClosedTabEntry[]>,
  slug: string,
  entries: readonly ClosedTabEntry[],
): Record<string, ClosedTabEntry[]> {
  // The home is never brought back: it is one step away.
  const kept = entries.filter((entry) => !isHomeUrl(entry.url));
  if (kept.length === 0) return closedTabs;
  const prev = closedTabs[slug] ?? [];
  const next = [...prev, ...kept].slice(-MAX_CLOSED_TABS_PER_WORKSPACE);
  return { ...closedTabs, [slug]: next };
}

function buildCloseOtherTabsResult(
  byWorkspace: Record<string, WorkspaceTabGroup>,
  tabId: string,
  scope: "others" | "right" = "others",
): {
  byWorkspace: Record<string, WorkspaceTabGroup>;
  slug: string;
  closed: ClosedTabEntry[];
} | null {
  const hit = findTabLocation(byWorkspace, tabId);
  if (!hit) return null;
  const { slug, group, index, back } = hit;
  const target = group.tabs[index];
  // In the full window "the others" are the tools of the same project.
  const concerned = (tab: TabSession) =>
    !homeLeads() || (isToolUrl(tab.url) && (tab.projectId ?? null) === (target?.projectId ?? null));
  const closingTabs = group.tabs.filter(
    (tab, i) => !tab.pinned && tab.id !== tabId && concerned(tab) && (scope === "others" || i > index),
  );
  if (closingTabs.length === 0) return null;

  const closingIds = new Set(closingTabs.map((tab) => tab.id));
  const nextTabs = group.tabs.filter((tab) => !closingIds.has(tab.id));
  const nextActiveTabId = closingIds.has(group.activeTabId)
    ? tabId
    : group.activeTabId;

  return {
    byWorkspace: {
      ...byWorkspace,
      [slug]: back(reconcileGroup(group, nextTabs, nextActiveTabId)),
    },
    slug,
    closed: closingTabs.map((tab) => closedEntry(group, tab)),
  };
}

// The full window: only tools are tabs. See `window-tabs.ts`.

/** How the write under way moves in the window's history. */
let visit: "push" | "replace" | "moved" = "push";

/** The group as the full window holds it. Pages that stop being tabs stay among the recent ones. */
function windowGroup(group: WorkspaceTabGroup, slug: string): WorkspaceTabGroup {
  const { group: flat, dropped } = flattenGroup(group, () => makeSession(homeUrl(slug), ""));
  let next = flat;
  for (const tab of [...dropped].reverse()) next = withBrowsingVisit(next, slug, tab.url, { title: tab.title });
  // A new-task tab keeps its draft only while a history still leads to it.
  const drafts = dropped.filter((tab) => isIssueDraftPath(tab.url)).map((tab) => tab.url);
  if (drafts.length === 0) return next;
  return {
    ...next,
    tabs: next.tabs.map((tab) =>
      tab === pageSessionOf(next)
        ? { ...tab, history: { stack: [...drafts, ...tab.history.stack], index: drafts.length + tab.history.index } }
        : tab,
    ),
  };
}

/** The active workspace, flat. Null without one. */
function frontWindow(state: TabStore): { slug: string; group: WorkspaceTabGroup } | null {
  const slug = state.activeWorkspaceSlug;
  const group = slug ? state.byWorkspace[slug] : undefined;
  return slug && group ? { slug, group: windowGroup(group, slug) } : null;
}

/** Records where a write takes the window, in the same write. */
function withVisit(state: TabStore, partial: Partial<TabStore>): Partial<TabStore> {
  const how = visit;
  visit = "push";
  if (!homeLeads() || how === "moved" || !partial.byWorkspace) return partial;
  const slug = partial.activeWorkspaceSlug ?? state.activeWorkspaceSlug;
  const next = slug ? partial.byWorkspace[slug] : undefined;
  const front = next?.tabs.find((tab) => tab.id === next.activeTabId);
  if (!slug || !next || !front) return partial;
  const before = state.byWorkspace[slug];
  const was = before?.tabs.find((tab) => tab.id === before.activeTabId);
  if (was?.url === front.url) return partial;
  const trail = recordVisit(next.trail, was?.url, front.url, how === "replace");
  return { ...partial, byWorkspace: { ...partial.byWorkspace, [slug]: { ...next, trail } } };
}

/** An address in the window: a page takes the place of the page, a tool gets its tab. */
function openInWindow(
  get: () => TabStore,
  set: (partial: Partial<TabStore>) => void,
  url: string,
  title: string,
  { activate, projectId }: { activate: boolean; projectId?: string | null },
): string {
  const front = frontWindow(get());
  if (!front) return "";
  const { slug } = front;
  let { group } = front;
  const write = (next: WorkspaceTabGroup, attention?: string) =>
    set({
      byWorkspace: { ...get().byWorkspace, [slug]: next },
      ...(attention && { tabAttention: { tabId: attention, sequence: (get().tabAttention?.sequence ?? 0) + 1 } }),
    });

  if (!isToolUrl(url)) {
    if (workspaceSlugForPath(url) !== slug) return "";
    if (group !== get().byWorkspace[slug]) write(group);
    get().navigateActiveSession(url);
    const shown = get().byWorkspace[slug];
    return (shown && pageSessionOf(shown)?.id) || "";
  }

  const owner = projectId !== undefined ? projectId : (group.projectId ?? null);
  const open = findTool(group, url, owner);
  if (open) {
    if (!activate) write(group, open.id);
    else {
      if (group !== get().byWorkspace[slug]) write(group);
      get().setActiveTab(open.id);
    }
    return open.id;
  }
  const tab: TabSession = { ...makeSession(url, title), projectId: owner, ...(!activate && { unseen: true }) };
  group = withActiveSessionVisit(group, slug);
  const added = reconcileGroup(group, [...group.tabs, tab], activate ? tab.id : group.activeTabId);
  const next = withBrowsingVisit(activate ? { ...added, projectId: owner } : added, slug, url, { title });
  write(next);
  return tab.id;
}

/** Closing a tool returns to where one was. The page never closes: it goes home. */
function closeInWindow(
  get: () => TabStore,
  set: (partial: Partial<TabStore>) => void,
  tabId: string,
) {
  const { byWorkspace, closedTabs, activeWorkspaceSlug } = get();
  const slug = Object.keys(byWorkspace).find((key) => allTabs(byWorkspace[key]!).some((tab) => tab.id === tabId));
  if (!slug) return;
  const group = windowGroup(byWorkspace[slug]!, slug);
  const index = group.tabs.findIndex((tab) => tab.id === tabId);
  const closing = group.tabs[index];
  if (!closing) return;
  if (!isToolUrl(closing.url)) {
    if (slug === activeWorkspaceSlug) get().navigateActiveSession(homeUrl(slug));
    return;
  }
  const tabs = group.tabs.filter((tab) => tab.id !== tabId);
  const activeTabId = group.activeTabId === tabId ? nextActiveAfterClose(group, tabs, index) : group.activeTabId;
  const gone = toolKey(closing.url, null);
  const kept = reconcileGroup(group, tabs, activeTabId);
  const front = tabs.find((tab) => tab.id === activeTabId);
  const trail = forgetVisits(group.trail, (url) => isToolUrl(url) && toolKey(url, null) === gone);
  set({
    byWorkspace: {
      ...byWorkspace,
      [slug]: {
        ...kept,
        ...(front && isToolUrl(front.url) && { projectId: front.projectId ?? null }),
        ...(trail && { trail }),
      },
    },
    closedTabs: appendClosedTabs(closedTabs, slug, [closedEntry(group, closing)]),
  });
}

/** Back, forward, or a jump in the window's history, past the tools closed since. */
function walkTrail(
  get: () => TabStore,
  set: (partial: Partial<TabStore>) => void,
  to: number,
) {
  const front = frontWindow(get());
  const trail = front?.group.trail;
  if (!front || !trail || to === trail.index) return;
  const { slug, group } = front;
  const step = to < trail.index ? -1 : 1;
  for (let at = to; at >= 0 && at < trail.stack.length; at += step) {
    const url = trail.stack[at]!;
    const tool = isToolUrl(url);
    const target = tool
      ? (group.tabs.find((tab) => tab.url === url) ??
        group.tabs.find((tab) => isToolUrl(tab.url) && toolKey(tab.url, null) === toolKey(url, null)))
      : pageSessionOf(group);
    if (!target) continue;
    const known = target.history.stack.lastIndexOf(url);
    const moved: TabSession = tool
      ? { ...target, unseen: false }
      : {
          ...target,
          url,
          resourceKey: resourceKeyForUrl(url),
          title: titleAfterMove(group, target, url),
          history:
            known >= 0
              ? { stack: target.history.stack, index: known }
              : { stack: [...target.history.stack, url].slice(-WINDOW_STACK_MAX), index: Math.min(target.history.stack.length, WINDOW_STACK_MAX - 1) },
        };
    const tabs = group.tabs.map((tab) => (tab.id === target.id ? moved : tab));
    visit = "moved";
    set({
      byWorkspace: {
        ...get().byWorkspace,
        [slug]: {
          ...reconcileGroup(group, tabs, target.id),
          ...(tool && { projectId: target.projectId ?? null }),
          trail: { stack: trail.stack, index: at },
        },
      },
    });
    return;
  }
}

/** A page session lives as long as the window: what it remembers is bounded. */
const WINDOW_STACK_MAX = 100;

// Store

const TAB_STORE_KEY = "multica_tabs";
// Built inside createJSONStorage's getter, which turns persistence off
// instead of throwing when storage is unavailable.
let tabStorage = null as WindowTabStorage | null;

export const useTabStore = create<TabStore>()(
  persist(
    (write, get) => {
      const set = (partial: Partial<TabStore>) => write(withVisit(get(), partial));
      return {
      activeWorkspaceSlug: null,
      byWorkspace: {},
      closedTabs: {},
      mountGeneration: 0,
      tabAttention: null,

      reopenClosedTab() {
        const { activeWorkspaceSlug, closedTabs, openTab, showProject } = get();
        if (!activeWorkspaceSlug) return null;
        const stack = closedTabs[activeWorkspaceSlug];
        if (!stack || stack.length === 0) return null;
        const entry = stack[stack.length - 1];
        const remaining = stack.slice(0, -1);
        set({
          closedTabs:
            remaining.length > 0
              ? { ...closedTabs, [activeWorkspaceSlug]: remaining }
              : Object.fromEntries(
                  Object.entries(closedTabs).filter(
                    ([slug]) => slug !== activeWorkspaceSlug,
                  ),
                ),
        });
        const group = get().byWorkspace[activeWorkspaceSlug];
        const projectId = entry.projectId ?? null;
        if (homeLeads()) return openTab(entry.url, entry.title, { activate: true, projectId }) || null;
        if (group && currentProjectId(group) !== projectId) {
          showProject(projectId, entry.url);
          return getActiveTab(get())?.id ?? null;
        }
        const id = openTab(entry.url, entry.title, { activate: true });
        return id || null;
      },

      setWindowed(windowed) {
        const changed = Object.entries(get().byWorkspace).flatMap(([slug, group]) => {
          const next = windowed ? windowGroup(group, slug) : splitGroup(group);
          return next === group ? [] : [[slug, next] as const];
        });
        if (changed.length === 0) return;
        visit = "moved";
        set({ byWorkspace: { ...get().byWorkspace, ...Object.fromEntries(changed) } });
      },

      setViewProject(projectId) {
        const { activeWorkspaceSlug: slug, byWorkspace } = get();
        const group = slug ? byWorkspace[slug] : undefined;
        if (!homeLeads() || !slug || !group || currentProjectId(group) === projectId) return;
        set({ byWorkspace: { ...byWorkspace, [slug]: { ...group, projectId } } });
      },

      showProject(projectId, openPath) {
        const { activeWorkspaceSlug: slug, byWorkspace } = get();
        const group = slug ? byWorkspace[slug] : undefined;
        if (!slug || !group) return;
        const path = openPath ? sanitizeTabPath(openPath) : null;
        if (homeLeads()) {
          get().setViewProject(projectId);
          get().navigateActiveSession(
            path ?? (projectId ? paths.workspace(slug).projectDetail(projectId) : defaultPathFor(slug)),
          );
          return;
        }
        if (currentProjectId(group) === projectId && !path) return;
        const from = getActiveTab(get());
        let next = swapProject(withActiveSessionVisit(group, slug), projectId, () => {
          const tab = makeSession(path ?? (projectId ? paths.workspace(slug).projectDetail(projectId) : defaultPathFor(slug)), "");
          // The page it was opened from stays one step back.
          if (from && canGoBackTo(from.url)) tab.history = { stack: [from.url, tab.url], index: 1 };
          return tab;
        });
        if (path) {
          const open = findTabForUrl(next, path);
          const tab = open ?? makeSession(path, "");
          next = reconcileGroup(next, open ? next.tabs : [...next.tabs, tab], tab.id);
        }
        const front = next.tabs.find((tab) => tab.id === next.activeTabId);
        if (front) next = withBrowsingVisit(next, slug, front.url, { title: front.title });
        set({ byWorkspace: { ...byWorkspace, [slug]: next } });
      },

      moveTabToProject(tabId, projectId) {
        const { byWorkspace } = get();
        if (homeLeads()) {
          const slug = Object.keys(byWorkspace).find((key) => byWorkspace[key]!.tabs.some((tab) => tab.id === tabId));
          const group = slug ? byWorkspace[slug] : undefined;
          if (!slug || !group) return;
          const next: WorkspaceTabGroup = {
            ...group,
            ...(group.activeTabId === tabId && { projectId }),
            tabs: group.tabs.map((tab) => (tab.id === tabId ? { ...tab, projectId } : tab)),
          };
          set({ byWorkspace: { ...byWorkspace, [slug]: next } });
          return;
        }
        const hit = findTabLocation(byWorkspace, tabId);
        if (!hit || currentProjectId(hit.group) === projectId) return;
        const { slug, group, index } = hit;
        const shown = currentProjectId(byWorkspace[slug]);
        const source = currentProjectId(group);
        const tab: TabSession = { ...group.tabs[index], pinned: false };
        const rest = group.tabs.filter((candidate) => candidate.id !== tabId);
        const emptied = rest.length === 0;
        const left = emptied
          ? group
          : reconcileGroup(group, rest, group.activeTabId === tabId ? nextActiveAfterClose(group, rest, index) : group.activeTabId);
        const known = hasTabsOf(left, projectId);
        let next = swapProject(left, projectId, () => tab);
        if (known) next = reconcileGroup(next, [...next.tabs, tab], next.activeTabId);
        if (emptied) next = dropProject(next, source);
        next = swapProject(next, emptied && shown === source ? (source ? null : projectId) : shown, () => defaultTabFor(slug));
        set({ byWorkspace: { ...byWorkspace, [slug]: next } });
      },

      forgetProject(projectId) {
        const { byWorkspace } = get();
        if (homeLeads()) {
          const changed = Object.entries(byWorkspace).map(([slug, group]) => {
            const flat = windowGroup(group, slug);
            const tabs = flat.tabs.map((tab) => {
              if (isToolUrl(tab.url)) return tab.projectId === projectId ? { ...tab, projectId: null } : tab;
              if (projectOfUrl(tab.url)?.projectId !== projectId) return tab;
              return { ...makeSession(defaultPathFor(slug), ""), id: tab.id };
            });
            const next = { ...flat, tabs, ...(flat.projectId === projectId && { projectId: null }) };
            return [slug, next] as const;
          });
          set({ byWorkspace: Object.fromEntries(changed) });
          return;
        }
        const changed = Object.entries(byWorkspace).flatMap(([slug, group]) => {
          if (!hasTabsOf(group, projectId)) return [];
          const shown = currentProjectId(group);
          const own = swapProject(group, projectId);
          const kept = own.tabs.filter((tab) => projectOfUrl(tab.url)?.projectId !== projectId);
          const home = dropProject(swapProject(own, null, () => defaultTabFor(slug)), projectId);
          const next = reconcileGroup(home, [...home.tabs, ...kept.map((tab) => ({ ...tab, pinned: false }))], home.activeTabId);
          return [[slug, shown === projectId ? next : swapProject(next, shown)] as const];
        });
        if (changed.length > 0) set({ byWorkspace: { ...byWorkspace, ...Object.fromEntries(changed) } });
      },

      switchWorkspace(slug, openPath) {
        // Defensive no-op if slug is empty/invalid — callers like the
        // NavigationAdapter's path-parser should already have filtered
        // these, but belt-and-braces keeps garbage out of the store.
        if (!slug) return;
        const current = get();
        // Another window may have shown this workspace since this window
        // last did; pick up its tabs instead of reviving a stale copy.
        const refreshed =
          slug !== current.activeWorkspaceSlug
            ? storedGroupIfNewer(slug, current.byWorkspace[slug])
            : undefined;
        const byWorkspace = refreshed
          ? { ...current.byWorkspace, [slug]: refreshed }
          : current.byWorkspace;
        const existing = byWorkspace[slug];

        if (homeLeads() && existing) {
          set({ activeWorkspaceSlug: slug, byWorkspace: { ...byWorkspace, [slug]: windowGroup(existing, slug) } });
          const clean = openPath ? sanitizeTabPath(openPath) : null;
          if (clean) get().navigateActiveSession(clean);
          return;
        }

        // Decide the desired active path for this workspace.
        const desiredPath = openPath ?? (existing ? null : defaultPathFor(slug));

        if (!existing) {
          // First time entering this workspace — create the group.
          const cleanDesired = desiredPath ? sanitizeTabPath(desiredPath) : null;
          const seedPath = cleanDesired ?? defaultPathFor(slug);
          const tab = makeSession(seedPath, "Issues");
          const nextGroup = withBrowsingVisit(
            reconcileGroup(null, [tab], tab.id),
            slug,
            seedPath,
            { title: tab.title },
          );
          set({
            activeWorkspaceSlug: slug,
            byWorkspace: {
              ...byWorkspace,
              [slug]: homeLeads() ? windowGroup(nextGroup, slug) : nextGroup,
            },
          });
          return;
        }

        // Workspace already has tabs. Either dedupe into an existing tab or
        // add a new one (when openPath was supplied and no tab matches it).
        if (desiredPath) {
          const clean = sanitizeTabPath(desiredPath);
          if (clean) {
            const match = findTabForUrl(existing, clean);
            if (match) {
              const nextGroup = withBrowsingVisit(
                reconcileGroup(existing, existing.tabs, match.id),
                slug,
                match.url,
                { title: match.title },
              );
              set({
                activeWorkspaceSlug: slug,
                byWorkspace: {
                  ...byWorkspace,
                  [slug]: nextGroup,
                },
              });
              return;
            }
            const tab = makeSession(clean, "Issues");
            const nextGroup = withBrowsingVisit(
              reconcileGroup(
                existing,
                [...existing.tabs, tab],
                tab.id,
              ),
              slug,
              clean,
              { title: tab.title },
            );
            set({
              activeWorkspaceSlug: slug,
              byWorkspace: {
                ...byWorkspace,
                [slug]: nextGroup,
              },
            });
            return;
          }
        }

        // No openPath (or openPath was rejected) — just restore the group.
        set(
          refreshed
            ? { activeWorkspaceSlug: slug, byWorkspace }
            : { activeWorkspaceSlug: slug },
        );
      },

      openTab(path, title, opts) {
        const { activeWorkspaceSlug, byWorkspace } = get();
        const clean = sanitizeTabPath(path);
        if (!activeWorkspaceSlug || !clean) return "";
        if (homeLeads()) {
          return openInWindow(get, set, clean, title, { activate: opts?.activate === true, projectId: opts?.projectId });
        }
        const group = byWorkspace[activeWorkspaceSlug];
        if (!group) return "";

        // Dedup by resourceKey: the existing tab keeps its own url (its
        // filters/anchor are its view state); we only focus it.
        const existing = findTabForUrl(group, clean);
        if (existing && opts?.activate !== true) {
          // A background open keeps the user where they are: point at the
          // tab already showing the resource instead of switching to it.
          set({
            tabAttention: {
              tabId: existing.id,
              sequence: (get().tabAttention?.sequence ?? 0) + 1,
            },
          });
          return existing.id;
        }
        if (existing) {
          const historyBase = withActiveSessionVisit(
            group,
            activeWorkspaceSlug,
          );
          const nextGroup = withBrowsingVisit(
            reconcileGroup(historyBase, group.tabs, existing.id),
            activeWorkspaceSlug,
            existing.url,
            { title: existing.title },
          );
          set({
            byWorkspace: {
              ...byWorkspace,
              [activeWorkspaceSlug]: nextGroup,
            },
          });
          return existing.id;
        }

        const tab = makeSession(clean, title);
        // Insert immediately right of the opener (the active tab) — browser
        // convention for cmd/middle/menu opens (MUL-5860) — rather than
        // appending. The pinned-first invariant caps the left edge: a pinned
        // opener's "right" is the start of the unpinned zone. The explicit
        // "+" button appends instead (see addTab).
        const activeIndex = group.tabs.findIndex(
          (t) => t.id === group.activeTabId,
        );
        const insertAt =
          activeIndex >= 0
            ? Math.max(activeIndex + 1, pinnedBoundary(group.tabs))
            : group.tabs.length;
        const nextTabs = [
          ...group.tabs.slice(0, insertAt),
          tab,
          ...group.tabs.slice(insertAt),
        ];
        const historyBase = withActiveSessionVisit(
          group,
          activeWorkspaceSlug,
        );
        const nextGroup = withBrowsingVisit(
          reconcileGroup(
            historyBase,
            nextTabs,
            opts?.activate === true ? tab.id : group.activeTabId,
          ),
          activeWorkspaceSlug,
          clean,
          { title: tab.title },
        );
        set({
          byWorkspace: {
            ...byWorkspace,
            [activeWorkspaceSlug]: nextGroup,
          },
        });
        return tab.id;
      },

      addTab(path, title) {
        const { activeWorkspaceSlug, byWorkspace } = get();
        const clean = sanitizeTabPath(path);
        if (!activeWorkspaceSlug || !clean) return "";
        if (homeLeads()) return openInWindow(get, set, clean, title, { activate: false });
        const group = byWorkspace[activeWorkspaceSlug];
        if (!group) return "";

        const tab = makeSession(clean, title);
        const historyBase = withActiveSessionVisit(
          group,
          activeWorkspaceSlug,
        );
        const nextGroup = withBrowsingVisit(
          reconcileGroup(
            historyBase,
            [...group.tabs, tab],
            group.activeTabId,
          ),
          activeWorkspaceSlug,
          clean,
          { title: tab.title },
        );
        set({
          byWorkspace: {
            ...byWorkspace,
            [activeWorkspaceSlug]: nextGroup,
          },
        });
        return tab.id;
      },

      closeTab(tabId) {
        if (tabCloseGuard && !tabCloseGuard(tabId)) return;
        if (homeLeads()) return closeInWindow(get, set, tabId);
        const { byWorkspace, closedTabs } = get();
        const hit = findTabLocation(byWorkspace, tabId);
        if (!hit) return;
        const { slug, group, index, back } = hit;
        const closing = group.tabs[index];
        const reseed = () => (homeLeads() ? makeSession(homeUrl(slug), "") : defaultTabFor(slug));

        if (homeLeads() && group.tabs.length === 1 && !isHomeUrl(closing.url)) {
          const home = reseed();
          set({
            byWorkspace: { ...byWorkspace, [slug]: back(reconcileGroup(group, [home], home.id)) },
            closedTabs: appendClosedTabs(closedTabs, slug, [closedEntry(group, closing)]),
          });
          return;
        }

        if (group.tabs.length === 1 && group.projectId) {
          // The last tab of a project: there is nothing left to show in it.
          const shown = currentProjectId(byWorkspace[slug]);
          const next = swapProject(group, shown === group.projectId ? null : shown, reseed);
          set({
            byWorkspace: { ...byWorkspace, [slug]: dropProject(next, group.projectId) },
            closedTabs: appendClosedTabs(closedTabs, slug, [closedEntry(group, closing)]),
          });
          return;
        }

        if (group.tabs.length === 1) {
          // Last tab in this workspace — reseed a default so the workspace
          // always has at least one tab. Closing a workspace as an explicit
          // action is a separate concern (Leave/Delete in Settings).
          const fresh = reseed();
          const nextGroup = withBrowsingVisit(
            reconcileGroup(group, [fresh], fresh.id),
            slug,
            fresh.url,
            { title: fresh.title },
          );
          const nextClosedTabs =
            closing.url !== fresh.url
              ? appendClosedTabs(closedTabs, slug, [closedEntry(group, closing)])
              : closedTabs;
          set({
            byWorkspace: {
              ...byWorkspace,
              [slug]: back(nextGroup),
            },
            closedTabs: nextClosedTabs,
          });
          return;
        }

        const nextTabs = group.tabs.filter((t) => t.id !== tabId);
        const nextActiveTabId =
          group.activeTabId === tabId
            ? nextActiveAfterClose(group, nextTabs, index)
            : group.activeTabId;

        set({
          byWorkspace: {
            ...byWorkspace,
            [slug]: back(reconcileGroup(group, nextTabs, nextActiveTabId)),
          },
          closedTabs: appendClosedTabs(closedTabs, slug, [closedEntry(group, closing)]),
        });
      },

      closeOtherTabs(tabId) {
        const { byWorkspace, closedTabs } = get();
        const next = buildCloseOtherTabsResult(byWorkspace, tabId);
        if (!next) return;
        set({
          byWorkspace: next.byWorkspace,
          closedTabs: appendClosedTabs(closedTabs, next.slug, next.closed),
        });
      },

      closeTabsToRight(tabId) {
        const { byWorkspace, closedTabs } = get();
        const next = buildCloseOtherTabsResult(byWorkspace, tabId, "right");
        if (!next) return;
        set({
          byWorkspace: next.byWorkspace,
          closedTabs: appendClosedTabs(closedTabs, next.slug, next.closed),
        });
      },

      setActiveTab(tabId) {
        const { byWorkspace, activeWorkspaceSlug } = get();
        const hit = findTabLocation(byWorkspace, tabId);
        if (!hit) return;
        const { slug, group, index } = hit;
        const tab = group.tabs[index]!;
        if (slug === activeWorkspaceSlug && group === byWorkspace[slug] && group.activeTabId === tabId && !tab.unseen) return;
        const tabs = tab.unseen ? group.tabs.map((other) => (other === tab ? { ...tab, unseen: false } : other)) : group.tabs;
        const next = reconcileGroup(group, tabs, tabId);
        set({
          activeWorkspaceSlug: slug,
          byWorkspace: {
            ...byWorkspace,
            [slug]: homeLeads() && isToolUrl(tab.url) ? { ...next, projectId: tab.projectId ?? null } : next,
          },
        });
      },

      updateTab(tabId, patch) {
        const { byWorkspace } = get();
        const hit = findTabLocation(byWorkspace, tabId);
        if (!hit) return;
        const { slug, group, index, back } = hit;
        const current = group.tabs[index];
        const next: TabSession = { ...current, ...patch };
        const titleChanged = next.title !== current.title;
        const nextTabs = titleChanged ? [...group.tabs] : group.tabs;
        if (titleChanged) nextTabs[index] = next;
        const nextGroup = withBrowsingHistoryTitle(
          titleChanged ? { ...group, tabs: nextTabs } : group,
          next.url,
          next.title,
        );
        if (!titleChanged && nextGroup === group) return;
        set({
          byWorkspace: {
            ...byWorkspace,
            [slug]: back(nextGroup),
          },
        });
      },

      rememberIssueIdentity(tabId, uuid, identifier) {
        const { byWorkspace } = get();
        const hit = findTabLocation(byWorkspace, tabId);
        if (!hit) return;
        const { slug, group, index, back } = hit;
        const segment = issueRouteSegment(group.tabs[index].url)?.toLowerCase();
        // A resolving tab may already have navigated away from this issue.
        if (segment !== uuid.toLowerCase() && segment !== identifier.toLowerCase()) return;
        const nextGroup = withIssueAlias(group, uuid, identifier);
        if (nextGroup === group) return;
        set({ byWorkspace: { ...byWorkspace, [slug]: back(nextGroup) } });
      },

      clearTabAttention(sequence) {
        if (get().tabAttention?.sequence !== sequence) return;
        set({ tabAttention: null });
      },

      navigateActiveSession(url, opts) {
        const { activeWorkspaceSlug, byWorkspace } = get();
        if (!activeWorkspaceSlug) return;
        const stored = byWorkspace[activeWorkspaceSlug];
        if (!stored) return;
        const clean = sanitizeTabPath(url);
        if (!clean) return;
        // A session never navigates out of its workspace — cross-workspace
        // pushes go through switchWorkspace at the adapter layer.
        if (workspaceSlugForPath(clean) !== activeWorkspaceSlug) return;

        const windowed = homeLeads();
        const group = windowed ? windowGroup(stored, activeWorkspaceSlug) : stored;
        const replace = opts?.replace === true;
        // In the full window a page goes to the page's session, whatever is in front.
        const target = windowed
          ? sessionFor(group, clean, replace)
          : group.tabs.find((t) => t.id === group.activeTabId);
        if (!target) {
          if (!windowed) return;
          if (replace) visit = "replace";
          openInWindow(get, set, clean, "", { activate: true });
          return;
        }
        const index = group.tabs.indexOf(target);
        const current = target;
        if (current.url === clean) {
          if (windowed && group.activeTabId !== current.id) get().setActiveTab(current.id);
          return;
        }

        let stack = replace
          ? [
              ...current.history.stack.slice(0, current.history.index),
              clean,
              ...current.history.stack.slice(current.history.index + 1),
            ]
          : [...current.history.stack.slice(0, current.history.index + 1), clean];
        let historyIndex = replace
          ? current.history.index
          : current.history.index + 1;
        if (windowed && stack.length > WINDOW_STACK_MAX) {
          historyIndex -= stack.length - WINDOW_STACK_MAX;
          stack = stack.slice(-WINDOW_STACK_MAX);
        }

        const next: TabSession = {
          ...current,
          url: clean,
          resourceKey: resourceKeyForUrl(clean),
          // A replaced address is most often the same page under its other name.
          title: replace ? current.title : titleAfterMove(group, current, clean),
          history: { stack, index: historyIndex },
        };
        const nextTabs = [...group.tabs];
        nextTabs[index] = next;
        const shown = windowed && group.activeTabId !== current.id
          ? reconcileGroup(group, nextTabs, current.id)
          : { ...group, tabs: nextTabs };
        const nextGroup = withBrowsingNavigation(
          replace
            ? withIssueAlias(
                shown,
                issueRouteSegment(current.url),
                issueRouteSegment(clean),
              )
            : shown,
          activeWorkspaceSlug,
          current,
          clean,
          replace,
        );
        if (replace) visit = "replace";
        set({
          byWorkspace: {
            ...byWorkspace,
            [activeWorkspaceSlug]: nextGroup,
          },
        });
      },

      goBack() {
        if (homeLeads()) return walkTrail(get, set, (frontWindow(get())?.group.trail?.index ?? 0) - 1);
        stepHistory(get, set, -1);
      },

      goForward() {
        if (homeLeads()) return walkTrail(get, set, (frontWindow(get())?.group.trail?.index ?? 0) + 1);
        stepHistory(get, set, +1);
      },

      goToHistoryIndex(historyIndex) {
        if (homeLeads()) return walkTrail(get, set, historyIndex);
        setHistoryIndex(get, set, historyIndex);
      },

      commitScrollMemento(tabId, routeKey, entries) {
        const { byWorkspace } = get();
        const hit = findTabLocation(byWorkspace, tabId);
        if (!hit) return;
        const { slug, group, index, back } = hit;
        const current = group.tabs[index];

        const nextScroll = { ...current.memento.scroll };
        for (const [containerKey, value] of Object.entries(entries)) {
          const key = scrollMementoKey(routeKey, containerKey);
          if (value.top <= 0 && (value.left ?? 0) <= 0 && value.contentKey === undefined) {
            delete nextScroll[key];
          } else {
            nextScroll[key] = value;
          }
        }

        // Skip the write when nothing changed (common: a zero-offset capture
        // for a container with no saved entry) — avoids a
        // re-entrant store tick from inside the Coordinator's subscription.
        const prevKeys = Object.keys(current.memento.scroll);
        const nextKeys = Object.keys(nextScroll);
        const unchanged =
          prevKeys.length === nextKeys.length &&
          nextKeys.every((k) => {
            const prev = current.memento.scroll[k];
            const next = nextScroll[k];
            return (
              prev !== undefined &&
              prev.top === next.top &&
              prev.height === next.height &&
              prev.left === next.left &&
              prev.contentKey === next.contentKey
            );
          });
        if (unchanged) return;

        const nextTabs = [...group.tabs];
        nextTabs[index] = {
          ...current,
          memento: { ...current.memento, scroll: nextScroll },
        };
        set({
          byWorkspace: {
            ...byWorkspace,
            [slug]: back({ ...group, tabs: nextTabs }),
          },
        });
      },

      commitViewState(tabId, routeKey, entryKey, value) {
        const { byWorkspace } = get();
        const hit = findTabLocation(byWorkspace, tabId);
        if (!hit) return;
        const { slug, group, index, back } = hit;
        const current = group.tabs[index];

        const key = scrollMementoKey(routeKey, entryKey);
        // Skip the write when nothing changed (covers clearing an absent
        // entry) — avoids a re-entrant store tick from inside a view effect.
        if (current.memento.view[key] === value) return;

        const nextView = { ...current.memento.view };
        if (value === undefined) {
          delete nextView[key];
        } else {
          // Re-writing an existing key refreshes its age (delete-then-set
          // moves it to the end of the insertion order the eviction reads).
          delete nextView[key];
          nextView[key] = value;
          const keys = Object.keys(nextView);
          for (let i = 0; i < keys.length - VIEW_MEMENTO_MAX_ENTRIES; i++) {
            delete nextView[keys[i]];
          }
        }

        const nextTabs = [...group.tabs];
        nextTabs[index] = {
          ...current,
          memento: { ...current.memento, view: nextView },
        };
        set({
          byWorkspace: {
            ...byWorkspace,
            [slug]: back({ ...group, tabs: nextTabs }),
          },
        });
      },

      reloadActiveTab() {
        const { activeWorkspaceSlug, byWorkspace, mountGeneration } = get();
        if (!activeWorkspaceSlug) return;
        const group = byWorkspace[activeWorkspaceSlug];
        if (!group) return;
        if (!group.tabs.some((t) => t.id === group.activeTabId)) return;
        set({ mountGeneration: mountGeneration + 1 });
      },

      closeActiveTab() {
        const { activeWorkspaceSlug, byWorkspace, closeTab } = get();
        if (!activeWorkspaceSlug) return;
        const group = byWorkspace[activeWorkspaceSlug];
        if (!group) return;
        closeTab(group.activeTabId);
      },

      moveTab(fromIndex, toIndex) {
        if (fromIndex === toIndex) return;
        const { activeWorkspaceSlug, byWorkspace } = get();
        if (!activeWorkspaceSlug) return;
        const group = byWorkspace[activeWorkspaceSlug];
        if (!group) return;
        if (fromIndex < 0 || fromIndex >= group.tabs.length) return;

        // Clamp the drop position to within the source tab's group (pinned vs
        // unpinned) so the "pinned tabs first" invariant survives drag-reorder.
        // Pinned zone is [0, boundary); unpinned zone is [boundary, length).
        const boundary = pinnedBoundary(group.tabs);
        const source = group.tabs[fromIndex];
        let clampedTo: number;
        if (source.pinned) {
          // boundary is exclusive upper bound for pinned-zone indices.
          clampedTo = Math.max(0, Math.min(toIndex, boundary - 1));
        } else {
          clampedTo = Math.max(boundary, Math.min(toIndex, group.tabs.length - 1));
        }
        if (clampedTo === fromIndex) return;
        set({
          byWorkspace: {
            ...byWorkspace,
            [activeWorkspaceSlug]: {
              ...group,
              tabs: arrayMove(group.tabs, fromIndex, clampedTo),
            },
          },
        });
      },

      togglePin(tabId) {
        const { byWorkspace } = get();
        const hit = findTabLocation(byWorkspace, tabId);
        if (!hit) return;
        const { slug, group, index, back } = hit;
        const current = group.tabs[index];
        const nextTab: TabSession = { ...current, pinned: !current.pinned };

        // Remove from current position, then insert at the new zone boundary:
        //   pinning   → end of pinned zone (just before first unpinned tab)
        //   unpinning → start of unpinned zone (right after last pinned tab)
        const withoutCurrent = [
          ...group.tabs.slice(0, index),
          ...group.tabs.slice(index + 1),
        ];
        const newBoundary = pinnedBoundary(withoutCurrent);
        const insertAt = newBoundary;
        const nextTabs = [
          ...withoutCurrent.slice(0, insertAt),
          nextTab,
          ...withoutCurrent.slice(insertAt),
        ];

        set({
          byWorkspace: {
            ...byWorkspace,
            [slug]: back({ ...group, tabs: nextTabs }),
          },
        });
      },

      validateWorkspaceSlugs(validSlugs) {
        const { activeWorkspaceSlug, byWorkspace } = get();
        let changed = false;
        const nextByWorkspace: Record<string, WorkspaceTabGroup> = {};
        for (const slug of Object.keys(byWorkspace)) {
          if (validSlugs.has(slug)) {
            nextByWorkspace[slug] = byWorkspace[slug];
          } else {
            changed = true;
          }
        }

        let nextActive = activeWorkspaceSlug;
        if (nextActive && !validSlugs.has(nextActive)) {
          nextActive = Object.keys(nextByWorkspace)[0] ?? null;
          changed = true;
        }

        if (!nextActive) {
          nextActive = Object.keys(nextByWorkspace)[0] ?? null;
          if (nextActive) changed = true;
        }

        if (!nextActive) {
          const fallbackSlug = validSlugs.values().next().value;
          if (fallbackSlug) {
            const fresh = defaultTabFor(fallbackSlug);
            nextByWorkspace[fallbackSlug] = withBrowsingVisit(
              reconcileGroup(null, [fresh], fresh.id),
              fallbackSlug,
              fresh.url,
              { title: fresh.title },
            );
            nextActive = fallbackSlug;
            changed = true;
          }
        }

        if (!changed) return;
        set({ byWorkspace: nextByWorkspace, activeWorkspaceSlug: nextActive });
      },

      reset() {
        set({
          activeWorkspaceSlug: null,
          byWorkspace: {},
          closedTabs: {},
          mountGeneration: 0,
          tabAttention: null,
        });
      },
      };
    },
    {
      name: TAB_STORE_KEY,
      version: 5,
      storage: createJSONStorage(
        () => (tabStorage = createWindowTabStorage(defaultStorage)),
      ),
      migrate: (persistedState, version) => {
        // v1 → v2: flat `tabs` array → per-workspace grouping.
        // Tabs whose path isn't workspace-scoped (root `/`, login, etc.)
        // are dropped — they have no workspace to belong to, and the new
        // model's invariant is "every tab lives in a workspace group".
        let state = persistedState;
        if (version < 2 && state && typeof state === "object") {
          state = migrateV1ToV2(state as Partial<V1Persisted>);
        }
        // v2 → v3: introduce `Tab.pinned`. Existing tabs default to
        // unpinned; pin ordering invariant trivially holds (no pinned tabs).
        if (version < 3 && state && typeof state === "object") {
          state = migrateV2ToV3(state as V2Persisted);
        }
        // v3 → v4: Tab → TabSession (MUL-4741). One-time import of legacy
        // view-state: `path` becomes `url`, identity/history/memento are
        // derived. Routers are no longer part of the model.
        if (version < 4 && state && typeof state === "object") {
          state = migrateV3ToV4(state as V3Persisted);
        }
        // v4 → v5: add workspace browsing history. Existing per-tab stacks
        // provide a best-effort seed so upgrading users do not lose every
        // known destination even though v4 had no cross-tab timestamps.
        if (version < 5 && state && typeof state === "object") {
          state = migrateV4ToV5(state as V4Persisted);
        }
        return state as V5Persisted;
      },
      partialize: (state) => partializeTabs(state),
      merge: (persistedState, currentState) =>
        mergePersistedTabs(persistedState, currentState),
    },
  ),
);

// Hydration from localStorage is synchronous, so by now the store holds
// exactly what this window loaded; later writes merge against it.
tabStorage?.setBaseline(partializeTabs(useTabStore.getState()).byWorkspace);

// Declared as a function: the store saves its tabs while this file still loads.
function partializeSessions(tabs: TabSession[]) {
  return tabs.map(({ id, url, title, pinned, history, memento, projectId, unseen }) => ({
    id,
    url,
    title,
    pinned,
    history,
    memento,
    ...(projectId !== undefined && { projectId }),
    ...(unseen && { unseen }),
  }));
}

function partializeTabs(state: PersistedTabState) {
  return {
    activeWorkspaceSlug: state.activeWorkspaceSlug,
    // mountGeneration is deliberately excluded: reload pressure must
    // never persist across restarts.
    byWorkspace: Object.fromEntries(
      Object.entries(state.byWorkspace).map(([slug, group]) => [
        slug,
        {
          activeTabId: group.activeTabId,
          // Persisted so the first close after a restart still lands on
          // the tab you were last looking at rather than falling back to
          // the positional neighbour.
          recentTabIds: group.recentTabIds,
          browsingHistory: group.browsingHistory,
          browsingHistoryTitles: group.browsingHistoryTitles,
          issueAliases: group.issueAliases,
          tabs: partializeSessions(group.tabs),
          ...(group.trail && { trail: group.trail }),
          ...(group.projectId && { projectId: group.projectId }),
          ...(group.otherProjects && {
            projectId: group.projectId ?? null,
            otherProjects: Object.fromEntries(
              Object.entries(group.otherProjects).map(([key, project]) => [
                key,
                { ...project, tabs: partializeSessions(project.tabs) },
              ]),
            ),
          }),
        },
      ]),
    ),
  };
}

/**
 * The newest persisted copy of `slug`'s group when another window changed
 * it since this window last held it, normalized like a hydrated group.
 */
function storedGroupIfNewer(
  slug: string,
  current: WorkspaceTabGroup | undefined,
): WorkspaceTabGroup | undefined {
  const stored = tabStorage?.readStoredGroup(TAB_STORE_KEY, slug);
  if (stored === undefined) return undefined;
  if (current) {
    const own = partializeTabs({
      activeWorkspaceSlug: slug,
      byWorkspace: { [slug]: current },
    }).byWorkspace[slug];
    if (JSON.stringify(own) === JSON.stringify(stored)) return undefined;
  }
  return mergePersistedTabs(
    { activeWorkspaceSlug: slug, byWorkspace: { [slug]: stored } },
    { activeWorkspaceSlug: null, byWorkspace: {} } as PersistedTabState,
  ).byWorkspace[slug];
}

/** The persisted slice of the store — what `merge` reads and rebuilds. */
interface PersistedTabState {
  activeWorkspaceSlug: string | null;
  byWorkspace: Record<string, WorkspaceTabGroup>;
}

/** The usable tabs of one persisted project. Null when it has none left. */
function restoreProject(
  persisted: Pick<V5PersistedGroup, "tabs" | "activeTabId" | "recentTabIds">,
  slug: string,
): ProjectTabs | null {
  const tabs: TabSession[] = [];
  for (const pTab of persisted.tabs) {
    const clean = sanitizeTabPath(pTab.url, slug);
    // Persisted url may have come from a stale version or a
    // manual edit. Drop rather than rewrite so we never silently
    // put users on a url that doesn't match the group's slug.
    if (!clean || workspaceSlugForPath(clean, slug) !== slug) {
      console.warn(
        `[tab-store] dropping persisted tab "${pTab.url}" from ` +
          `group "${slug}" — url/slug mismatch`,
      );
      continue;
    }
    const stack =
      Array.isArray(pTab.history?.stack) && pTab.history.stack.length > 0
        ? pTab.history.stack
        : [clean];
    const index = Math.min(
      Math.max(pTab.history?.index ?? stack.length - 1, 0),
      stack.length - 1,
    );
    tabs.push({
      id: pTab.id,
      url: clean,
      resourceKey: resourceKeyForUrl(clean),
      title: pTab.title,
      pinned: pTab.pinned === true,
      history: { stack, index },
      memento:
        pTab.memento && typeof pTab.memento.scroll === "object"
          ? {
              scroll: pTab.memento.scroll,
              // Persisted by builds that predate the generic view-state
              // entries — normalize to the current shape.
              view:
                typeof pTab.memento.view === "object" && pTab.memento.view
                  ? pTab.memento.view
                  : {},
            }
          : emptyMemento(),
      ...((pTab.projectId === null || typeof pTab.projectId === "string") && { projectId: pTab.projectId }),
      ...(pTab.unseen === true && { unseen: true }),
    });
  }
  if (tabs.length === 0) return null;
  // Enforce the "pinned first" invariant on rehydration in case a
  // user (or a buggy older write) persisted the pinned tabs out of
  // order. Stable sort preserves intra-group order.
  tabs.sort((a, b) => (a.pinned === b.pinned ? 0 : a.pinned ? -1 : 1));
  return {
    tabs,
    activeTabId: tabs.some((t) => t.id === persisted.activeTabId) ? persisted.activeTabId : tabs[0].id,
    recentTabIds: Array.isArray(persisted.recentTabIds)
      ? persisted.recentTabIds.filter((id) => typeof id === "string")
      : [],
  };
}

/** Which project was on screen, and the tabs of the others. */
function restoreOtherProjects(
  { projectId, otherProjects }: V5PersistedGroup,
  slug: string,
): Pick<WorkspaceTabGroup, "projectId" | "otherProjects"> {
  if (!otherProjects || typeof otherProjects !== "object") {
    return typeof projectId === "string" && projectId ? { projectId } : {};
  }
  return {
    projectId: typeof projectId === "string" && projectId ? projectId : null,
    otherProjects: Object.fromEntries(
      Object.entries(otherProjects as Record<string, Partial<V5PersistedGroup> | null>).flatMap(([key, project]) => {
        const restored = Array.isArray(project?.tabs)
          ? restoreProject({ activeTabId: "", ...project, tabs: project.tabs }, slug)
          : null;
        return restored ? [[key, restored]] : [];
      }),
    ),
  };
}

/**
 * Rebuild live sessions from a persisted payload.
 *
 * Every persisted field is treated as untrusted: urls are re-sanitized and
 * checked against their group's slug, history indices are clamped, and a
 * missing memento is replaced. Fields that are *derivable* are not read at
 * all — notably `icon`, which older builds persisted and which may name the
 * icon a route used to have. The tab bar computes the icon from `url`, so a
 * stale or unknown persisted name cannot survive rehydration.
 *
 * Exported for tests; production calls it through the persist `merge` hook.
 */
export function mergePersistedTabs<T extends PersistedTabState>(
  persistedState: unknown,
  currentState: T,
): T {
  const persisted = persistedState as Partial<V5Persisted> | undefined;
  if (!persisted?.byWorkspace) return currentState;

  const byWorkspace: Record<string, WorkspaceTabGroup> = {};
  for (const [slug, pGroup] of Object.entries(persisted.byWorkspace)) {
    const { tabs, activeTabId, recentTabIds } = restoreProject(pGroup, slug) ?? {};
    if (!tabs || !activeTabId || !recentTabIds) continue;
    // reconcileGroup filters the persisted MRU order down to live tab ids
    // (tabs dropped just above), drops the active tab from it, and dedupes.
    const browsingHistory = normalizeBrowsingHistory(
      pGroup.browsingHistory,
      slug,
    );
    const trail = restoreTrail(
      pGroup.trail,
      (url) => sanitizeTabPath(url, slug) !== null && workspaceSlugForPath(url, slug) === slug,
    );
    byWorkspace[slug] = reconcileGroup(
      {
        tabs,
        activeTabId,
        recentTabIds,
        ...(trail && { trail }),
        browsingHistory,
        browsingHistoryTitles: normalizeBrowsingHistoryTitles(
          pGroup.browsingHistoryTitles,
          browsingHistory,
          tabs,
        ),
        issueAliases: normalizeIssueAliases(pGroup.issueAliases, tabs),
        ...restoreOtherProjects(pGroup, slug),
      },
      tabs,
      activeTabId,
    );
  }

  const activeWorkspaceSlug =
    persisted.activeWorkspaceSlug && byWorkspace[persisted.activeWorkspaceSlug]
      ? persisted.activeWorkspaceSlug
      : (Object.keys(byWorkspace)[0] ?? null);

  return { ...currentState, byWorkspace, activeWorkspaceSlug };
}

function stepHistory(
  get: () => TabStore,
  set: (partial: Partial<TabStore>) => void,
  delta: -1 | 1,
) {
  const active = getActiveTab(get());
  if (!active) return;
  setHistoryIndex(get, set, active.history.index + delta);
}

function setHistoryIndex(
  get: () => TabStore,
  set: (partial: Partial<TabStore>) => void,
  historyIndex: number,
) {
  if (!Number.isInteger(historyIndex)) return;
  const { activeWorkspaceSlug, byWorkspace } = get();
  if (!activeWorkspaceSlug) return;
  const group = byWorkspace[activeWorkspaceSlug];
  if (!group) return;
  const index = group.tabs.findIndex((t) => t.id === group.activeTabId);
  if (index < 0) return;
  const current = group.tabs[index];
  if (
    historyIndex === current.history.index ||
    historyIndex < 0 ||
    historyIndex >= current.history.stack.length
  ) {
    return;
  }
  const url = current.history.stack[historyIndex];
  const next: TabSession = {
    ...current,
    url,
    resourceKey: resourceKeyForUrl(url),
    title: titleAfterMove(group, current, url),
    history: { ...current.history, index: historyIndex },
  };
  const nextTabs = [...group.tabs];
  nextTabs[index] = next;
  const nextGroup = withBrowsingNavigation(
    { ...group, tabs: nextTabs },
    activeWorkspaceSlug,
    current,
    url,
    false,
  );
  set({
    byWorkspace: {
      ...byWorkspace,
      [activeWorkspaceSlug]: nextGroup,
    },
  });
}

// Persisted shapes (for migration)

interface V1Tab {
  id: string;
  path: string;
  title: string;
  icon: string;
}

interface V1Persisted {
  tabs: V1Tab[];
  activeTabId: string;
}

interface V2PersistedTab {
  id: string;
  path: string;
  title: string;
  icon: string;
}

interface V2PersistedGroup {
  tabs: V2PersistedTab[];
  activeTabId: string;
}

interface V2Persisted {
  activeWorkspaceSlug: string | null;
  byWorkspace: Record<string, V2PersistedGroup>;
}

interface V3PersistedTab {
  id: string;
  path: string;
  title: string;
  icon: string;
  pinned: boolean;
}

interface V3PersistedGroup {
  tabs: V3PersistedTab[];
  activeTabId: string;
}

interface V3Persisted {
  activeWorkspaceSlug: string | null;
  byWorkspace: Record<string, V3PersistedGroup>;
}

interface V4PersistedTab {
  id: string;
  url: string;
  title: string;
  /**
   * Legacy. v4 payloads written before route icons became derived state still
   * carry an icon name, and that name can be stale (a tab opened on an older
   * build kept whatever the route mapped to then). It is never read on
   * rehydration — the tab bar derives the icon from `url` — and `partialize`
   * drops it on the next write.
   */
  icon?: string;
  pinned: boolean;
  history: { stack: string[]; index: number };
  /** `view` is absent in payloads written before the generic view-state
   *  entries existed; rehydration normalizes it to `{}`. */
  memento: { scroll: TabMemento["scroll"]; view?: TabMemento["view"] };
  projectId?: unknown;
  unseen?: unknown;
}

interface V4PersistedGroup {
  tabs: V4PersistedTab[];
  activeTabId: string;
  /**
   * MRU activation order. Optional: payloads written before MUL-5665 don't
   * have it, and an absent order simply means the first close of that group
   * falls back to the positional neighbour. Re-validated on rehydration, so
   * a stale id from a hand-edited payload can never become the active tab.
   */
  recentTabIds?: string[];
}

interface V4Persisted {
  activeWorkspaceSlug: string | null;
  byWorkspace: Record<string, V4PersistedGroup>;
}

interface V5PersistedGroup extends V4PersistedGroup {
  browsingHistory: string[];
  browsingHistoryTitles?: Record<string, string>;
  issueAliases?: unknown;
  projectId?: unknown;
  otherProjects?: unknown;
  trail?: unknown;
}

interface V5Persisted {
  activeWorkspaceSlug: string | null;
  byWorkspace: Record<string, V5PersistedGroup>;
}

export function migrateV4ToV5(v4: V4Persisted): V5Persisted {
  const byWorkspace: Record<string, V5PersistedGroup> = {};
  for (const [slug, group] of Object.entries(v4.byWorkspace ?? {})) {
    const byId = new Map(group.tabs.map((tab) => [tab.id, tab]));
    const orderedTabIds = [
      group.activeTabId,
      ...(group.recentTabIds ?? []),
      ...group.tabs.map((tab) => tab.id),
    ];
    const seenTabIds = new Set<string>();
    const candidates: string[] = [];
    for (const tabId of orderedTabIds) {
      if (seenTabIds.has(tabId)) continue;
      seenTabIds.add(tabId);
      const tab = byId.get(tabId);
      if (!tab) continue;
      candidates.push(tab.url, ...[...tab.history.stack].reverse());
    }
    byWorkspace[slug] = {
      ...group,
      browsingHistory: normalizeBrowsingHistory(candidates, slug),
      browsingHistoryTitles: Object.fromEntries(
        group.tabs.flatMap((tab) => {
          const title = normalizedBrowsingHistoryTitle(tab.title);
          return title
            ? [[browsingHistoryKeyForUrl(tab.url), title] as const]
            : [];
        }),
      ),
    };
  }
  return {
    activeWorkspaceSlug: v4.activeWorkspaceSlug ?? null,
    byWorkspace,
  };
}

export function migrateV3ToV4(v3: V3Persisted): V4Persisted {
  const byWorkspace: Record<string, V4PersistedGroup> = {};
  for (const [slug, group] of Object.entries(v3.byWorkspace ?? {})) {
    byWorkspace[slug] = {
      activeTabId: group.activeTabId,
      // `icon` is deliberately not carried over: it is derived from the url
      // at render time, and a v3 payload's icon may predate the current
      // route → icon map.
      tabs: group.tabs.map((t) => ({
        id: t.id,
        url: t.path,
        title: t.title,
        pinned: t.pinned,
        history: { stack: [t.path], index: 0 },
        memento: emptyMemento(),
      })),
    };
  }
  return {
    activeWorkspaceSlug: v3.activeWorkspaceSlug ?? null,
    byWorkspace,
  };
}

export function migrateV2ToV3(v2: V2Persisted): V3Persisted {
  const byWorkspace: Record<string, V3PersistedGroup> = {};
  for (const [slug, group] of Object.entries(v2.byWorkspace ?? {})) {
    byWorkspace[slug] = {
      activeTabId: group.activeTabId,
      tabs: group.tabs.map((t) => ({ ...t, pinned: false })),
    };
  }
  return {
    activeWorkspaceSlug: v2.activeWorkspaceSlug ?? null,
    byWorkspace,
  };
}

export function migrateV1ToV2(v1: Partial<V1Persisted>): V2Persisted {
  const byWorkspace: Record<string, V2PersistedGroup> = {};
  const oldTabs = v1.tabs ?? [];
  for (const tab of oldTabs) {
    const slug = workspaceSlugForPath(tab.path);
    if (!slug) continue; // drop root / global-path tabs
    if (!byWorkspace[slug]) byWorkspace[slug] = { tabs: [], activeTabId: "" };
    byWorkspace[slug].tabs.push({
      id: tab.id,
      path: tab.path,
      title: tab.title,
      icon: tab.icon,
    });
  }

  // Each group needs a valid activeTabId. Prefer the one from v1 if it
  // landed in this group; otherwise fall back to the first tab.
  for (const slug of Object.keys(byWorkspace)) {
    const group = byWorkspace[slug];
    const hasOldActive = group.tabs.some((t) => t.id === v1.activeTabId);
    group.activeTabId = hasOldActive
      ? (v1.activeTabId as string)
      : group.tabs[0].id;
  }

  // Active workspace: whichever group inherited the v1 activeTab, falling
  // back to the first group we created (arbitrary but deterministic given
  // Object.keys iteration order on string keys).
  let activeWorkspaceSlug: string | null = null;
  for (const slug of Object.keys(byWorkspace)) {
    if (byWorkspace[slug].activeTabId === v1.activeTabId) {
      activeWorkspaceSlug = slug;
      break;
    }
  }
  if (!activeWorkspaceSlug) {
    activeWorkspaceSlug = Object.keys(byWorkspace)[0] ?? null;
  }

  return { activeWorkspaceSlug, byWorkspace };
}

// Selectors (convenience hooks)

/**
 * Pure non-hook helper — useful from event handlers / effects that already
 * need `.getState()`. For React subscriptions prefer the stable selectors
 * below.
 */
export function getActiveTab(s: TabStore): TabSession | null {
  if (!s.activeWorkspaceSlug) return null;
  const group = s.byWorkspace[s.activeWorkspaceSlug];
  if (!group) return null;
  return group.tabs.find((t) => t.id === group.activeTabId) ?? null;
}

/**
 * The active workspace's tab group, or null when no workspace is active.
 *
 * Zustand compares selector returns with `Object.is`. Because `updateTab` /
 * `navigateActiveSession` replace the group object on every change
 * (immutable update), this selector returns a new reference on those
 * events — that's fine for TabBar which needs to observe tab-list changes,
 * but don't use this selector from components that only care about one
 * primitive (use `useActiveTabIdentity` / `useActiveTabHistory` instead).
 */
export function useActiveGroup(): WorkspaceTabGroup | null {
  return useTabStore((s) =>
    s.activeWorkspaceSlug ? (s.byWorkspace[s.activeWorkspaceSlug] ?? null) : null,
  );
}

/**
 * Active tab id + active workspace slug as a compact pair. Both primitives
 * are stable across unrelated store updates, so consumers don't re-render.
 */
export function useActiveTabIdentity(): { slug: string | null; tabId: string | null } {
  const slug = useTabStore((s) => s.activeWorkspaceSlug);
  const tabId = useTabStore((s) =>
    s.activeWorkspaceSlug
      ? (s.byWorkspace[s.activeWorkspaceSlug]?.activeTabId ?? null)
      : null,
  );
  return { slug, tabId };
}

/** The active session's url as a primitive (Coordinator, providers). */
export function useActiveTabUrl(): string | null {
  return useTabStore((s) => getActiveTab(s)?.url ?? null);
}

/** What back and forward walk: the window's trail, or the active tab's history. */
export function historyOf(s: TabStore): { stack: string[]; index: number } | undefined {
  if (!homeLeads()) return getActiveTab(s)?.history;
  return s.activeWorkspaceSlug ? s.byWorkspace[s.activeWorkspaceSlug]?.trail : undefined;
}

/**
 * History tracking for the active tab. The stack reference changes only on
 * actual navigation, so subscribers do not re-render for unrelated updates.
 */
export function useActiveTabHistory(): {
  historyIndex: number;
  historyLength: number;
  historyEntries: string[];
} {
  const historyIndex = useTabStore((s) => historyOf(s)?.index ?? 0);
  const historyLength = useTabStore((s) => historyOf(s)?.stack.length ?? 1);
  const historyEntries = useTabStore((s) => historyOf(s)?.stack ?? EMPTY_HISTORY_ENTRIES);
  return { historyIndex, historyLength, historyEntries };
}

const EMPTY_HISTORY_ENTRIES: string[] = [];
const EMPTY_BROWSING_HISTORY_TITLES: Record<string, string> = {};

/** Workspace browsing history shared by all tabs, newest first. */
export function useActiveBrowsingHistory(): string[] {
  return useTabStore((s) => {
    if (!s.activeWorkspaceSlug) return EMPTY_HISTORY_ENTRIES;
    return (
      s.byWorkspace[s.activeWorkspaceSlug]?.browsingHistory ??
      EMPTY_HISTORY_ENTRIES
    );
  });
}

/** Persisted display-title fallbacks keyed by browsing-history resource. */
export function useActiveBrowsingHistoryTitles(): Record<string, string> {
  return useTabStore((s) => {
    if (!s.activeWorkspaceSlug) return EMPTY_BROWSING_HISTORY_TITLES;
    return (
      s.byWorkspace[s.activeWorkspaceSlug]?.browsingHistoryTitles ??
      EMPTY_BROWSING_HISTORY_TITLES
    );
  });
}
