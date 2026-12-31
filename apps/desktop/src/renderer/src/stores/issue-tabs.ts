import { useSyncExternalStore } from "react";
import { registerDraftCleanup } from "@multica/core/drafts";
import { createIssueDraftStore, useIssueDraftStore } from "@multica/core/issues/stores/draft-store";
import { useIssueOpeningStore } from "@multica/core/issues/stores/issue-opening-store";
import { paths, workspaceSlugForPath } from "@multica/core/paths";
import { defaultStorage } from "@multica/core/platform";
import { createSafeId } from "@multica/core/utils";
import { allTabs, currentProjectId } from "./project-tabs";
import { isIssueDraftPath, resourceKeyForUrl, useTabStore, type TabSession, type WorkspaceTabGroup } from "./tab-store";

export function openIssueTab() {
  const { activeWorkspaceSlug, byWorkspace, addTab, setActiveTab } = useTabStore.getState();
  if (!activeWorkspaceSlug) return;
  const workspace = paths.workspace(activeWorkspaceSlug);
  const url = useIssueOpeningStore.getState().newTabTarget === "issues"
    ? workspace.issues()
    : workspace.composeIssue(createSafeId());
  // A task written among the tabs of a project starts in that project.
  const projectId = currentProjectId(byWorkspace[activeWorkspaceSlug]);
  if (projectId && isIssueDraftPath(url)) issueTabDraft(url).getState().setDraft({ projectId });
  const id = addTab(url, "");
  if (id) setActiveTab(id);
}

const storageKey = "multica_issue_tab";
const drafts = new Map<string, ReturnType<typeof createIssueDraftStore>>();

function retainsDraft(group: WorkspaceTabGroup | undefined, url: string) {
  return group && allTabs(group).some((tab) => tab.history.stack.includes(url));
}

// A tab gets a new session id on reopen. Its local route survives both reopen
// and navigation, and remains bound to the original workspace during uploads.
export function issueTabDraft(url: string) {
  const existing = drafts.get(url);
  if (existing) return existing;
  const slug = workspaceSlugForPath(url)!;
  const key = storageKey + ":" + slug + ":" + url.split("/").at(-1);
  const store = createIssueDraftStore(key, {
    ...defaultStorage,
    setItem(name, value) {
      if (drafts.get(url) === store && retainsDraft(useTabStore.getState().byWorkspace[slug], url)) {
        defaultStorage.setItem(name, value);
      }
    },
  });
  drafts.set(url, store);
  return store;
}

const noopSubscribe = () => () => {};
export function useIssueTabTitle(url: string) {
  const store = isIssueDraftPath(url) ? issueTabDraft(url) : null;
  return useSyncExternalStore(store?.subscribe ?? noopSubscribe, () => {
    if (!store) return null;
    const { title, description } = store.getState().draft;
    return (title.trim() || description.trim()).split("\n", 1)[0].slice(0, 80);
  });
}

registerDraftCleanup({
  storageKey,
  workspaceScoped: true,
  resetInMemory: () => drafts.clear(),
});

/**
 * In the full window a new task is written in the dialog, not in a tab: what
 * was typed in such a tab and not sent becomes the dialog's draft, when the
 * dialog holds none. Nothing is thrown away otherwise.
 */
export function adoptComposeDraft(slug: string): void {
  const group = useTabStore.getState().byWorkspace[slug];
  if (!group || useIssueDraftStore.getState().hasDraft()) return;
  const urls = allTabs(group).flatMap((tab) => tab.history.stack).reverse();
  for (const url of urls) {
    if (!isIssueDraftPath(url) || workspaceSlugForPath(url) !== slug) continue;
    const tab = issueTabDraft(url);
    if (!tab.getState().hasDraft()) continue;
    useIssueDraftStore.getState().setDraft(tab.getState().draft);
    tab.getState().clearDraft();
    return;
  }
}

// Only open history is persisted. Closed tabs stay in the bounded undo
// stack for this session. Reopen pops and re-adds in two synchronous writes.
export function trackIssueTabs() {
  return useTabStore.subscribe((state, previous) => {
    if (!drafts.size) return;
    if (state.byWorkspace === previous.byWorkspace && state.closedTabs === previous.closedTabs) return;
    queueMicrotask(() => {
      const { byWorkspace, closedTabs } = useTabStore.getState();
      for (const [url, store] of drafts) {
        const slug = workspaceSlugForPath(url);
        if (slug && previous.byWorkspace[slug] === byWorkspace[slug] &&
          previous.closedTabs[slug] === closedTabs[slug]) continue;
        const wasOpen = slug && retainsDraft(previous.byWorkspace[slug], url);
        if (slug && retainsDraft(byWorkspace[slug], url)) {
          // Re-persist the in-memory copy only on undo-close.
          if (!wasOpen) store.setState({ draft: store.getState().draft });
          continue;
        }
        if (wasOpen) store.persist.clearStorage();
        if (!slug || !closedTabs[slug]?.some((entry) => entry.url === url)) {
          drafts.delete(url);
        }
      }
    });
  });
}

// The submitter may now be in the background, in history, or recently closed.
// Never act on whichever tab happens to be active when the server replies.
export function replaceIssueTab(slug: string, source: string, destination: string) {
  const { activeWorkspaceSlug, byWorkspace, navigateActiveSession } = useTabStore.getState();
  const group = byWorkspace[slug];
  if (activeWorkspaceSlug === slug && group?.tabs.some((tab) => tab.id === group.activeTabId && tab.url === source)) {
    navigateActiveSession(destination, { replace: true });
    return;
  }
  useTabStore.setState((state) => {
    const group = state.byWorkspace[slug];
    if (!group) return state;
    const replaceIn = (tabs: TabSession[]) => tabs.map((tab) => {
      if (!tab.history.stack.includes(source)) return tab;
      const stack = tab.history.stack.map((url) => url === source ? destination : url);
      return {
        ...tab,
        ...(tab.url === source && {
          url: destination,
          resourceKey: resourceKeyForUrl(destination),
          title: "",
        }),
        history: { ...tab.history, stack },
      };
    });
    const otherProjects = group.otherProjects && Object.fromEntries(
      Object.entries(group.otherProjects).map(([key, project]) => [key, { ...project, tabs: replaceIn(project.tabs) }]),
    );
    const closed = state.closedTabs[slug];
    return {
      byWorkspace: { ...state.byWorkspace, [slug]: { ...group, tabs: replaceIn(group.tabs), ...(otherProjects && { otherProjects }) } },
      closedTabs: closed ? {
        ...state.closedTabs,
        [slug]: closed.map((entry) => entry.url === source ? { ...entry, url: destination, title: "" } : entry),
      } : state.closedTabs,
    };
  });
}
