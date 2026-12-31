// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setHomeLeads } from "./home-url";
import { historyOf, mergePersistedTabs, useTabStore } from "./tab-store";

const state = () => useTabStore.getState();
const group = () => state().byWorkspace.acme!;
const front = () => group().tabs.find((tab) => tab.id === group().activeTabId)!;
const urls = () => group().tabs.map((tab) => tab.url);
const open = (url: string, activate = true) => state().openTab(url, "", { activate });
const go = (url: string) => state().navigateActiveSession(url);

/** The former layout: a tab per page, grouped by project. */
function formerLayout() {
  setHomeLeads(false);
  state().switchWorkspace("acme", "/acme/issues");
  open("/acme/terminal/t1?target=local");
  open("/acme/inbox");
  state().showProject("p1", "/acme/projects/p1");
  open("/acme/browser/b1?url=https%3A%2F%2Fexample.com");
  open("/acme/compose/d1", false);
}

function enter() {
  setHomeLeads(true);
  state().setWindowed(true);
}

beforeEach(() => {
  setHomeLeads(false);
  useTabStore.setState({ activeWorkspaceSlug: null, byWorkspace: {}, closedTabs: {} });
});
afterEach(() => setHomeLeads(false));

describe("saved tabs of the former layout", () => {
  it("keep every tool in its project and turn pages into recent ones", () => {
    formerLayout();
    enter();
    expect(group().otherProjects).toBeUndefined();
    const tools = group().tabs.slice(1).map((tab) => [tab.url.split("?")[0], tab.projectId]);
    expect(tools).toEqual([
      ["/acme/browser/b1", "p1"],
      ["/acme/terminal/t1", null],
    ]);
    // The one in front stays in front, and one page stays behind it.
    expect(front().url).toContain("/acme/browser/b1");
    expect(group().tabs[0]!.url).toBe("/acme/projects/p1");
    for (const page of ["/acme/issues", "/acme/inbox", "/acme/projects/p1"]) {
      expect(group().browsingHistory).toContain(page);
    }
    // A new-task draft stays reachable, so it is not deleted.
    expect(group().tabs[0]!.history.stack).toContain("/acme/compose/d1");
  });

  it("can be entered twice without moving anything", () => {
    formerLayout();
    enter();
    const once = group();
    state().setWindowed(true);
    expect(group()).toBe(once);
  });

  it("come back as they were grouped when the former layout returns", () => {
    formerLayout();
    enter();
    setHomeLeads(false);
    state().setWindowed(false);
    expect(group().projectId).toBe("p1");
    expect(urls().map((url) => url.split("?")[0])).toEqual(["/acme/projects/p1", "/acme/browser/b1"]);
    expect(group().otherProjects?.[""]?.tabs.map((tab) => tab.url.split("?")[0])).toEqual(["/acme/terminal/t1"]);
    expect(group().tabs.some((tab) => tab.projectId !== undefined)).toBe(false);
  });

  it("survive a restart", () => {
    formerLayout();
    enter();
    open("/acme/terminal/t2", false);
    const saved = JSON.parse(JSON.stringify({ activeWorkspaceSlug: "acme", byWorkspace: state().byWorkspace }));
    const restored = mergePersistedTabs(saved, { activeWorkspaceSlug: null, byWorkspace: {} }).byWorkspace as ReturnType<
      typeof state
    >["byWorkspace"];
    expect(restored.acme!.tabs.map((tab) => [tab.url, tab.projectId, tab.unseen])).toEqual(
      group().tabs.map((tab) => [tab.url, tab.projectId, tab.unseen]),
    );
    expect(restored.acme!.trail).toEqual(group().trail);
    expect(restored.acme!.projectId).toBe(group().projectId);
  });
});

describe("in the full window", () => {
  beforeEach(() => {
    enter();
    state().switchWorkspace("acme", "/acme/issues");
  });

  it("opens a page in the place of the page, whatever asks", () => {
    open("/acme/inbox");
    open("/acme/projects", false);
    state().addTab("/acme/usage", "");
    go("/acme/settings");
    expect(urls()).toEqual(["/acme/settings"]);
  });

  it("opens a tool in a tab of the project on screen, once", () => {
    state().setViewProject("p1");
    const id = open("/acme/diffs");
    expect(front().projectId).toBe("p1");
    go("/acme/inbox");
    expect(open("/acme/diffs")).toBe(id);
    expect(group().tabs).toHaveLength(2);
    go("/acme/inbox");
    state().setViewProject("p2");
    expect(open("/acme/diffs")).not.toBe(id);
  });

  it("opens behind with a mark until it is looked at", () => {
    const id = open("/acme/terminal/t1", false);
    expect(front().url).toBe("/acme/issues");
    expect(group().tabs[1]!.unseen).toBe(true);
    state().setActiveTab(id);
    expect(front().unseen).toBeFalsy();
  });

  it("keeps a tool that changes its address in its tab", () => {
    open("/acme/browser/b1?url=a");
    state().navigateActiveSession("/acme/browser/b1?url=b", { replace: true });
    open("/acme/file?root=r&path=one");
    go("/acme/file?root=r&path=two");
    expect(urls()).toEqual(["/acme/issues", "/acme/browser/b1?url=b", "/acme/file?root=r&path=two"]);
  });

  it("closes a tool and returns to where one was", () => {
    go("/acme/inbox");
    const id = open("/acme/terminal/t1");
    state().closeTab(id);
    expect(front().url).toBe("/acme/inbox");
    expect(historyOf(state())?.stack).toEqual(["/acme/issues", "/acme/inbox"]);
    expect(state().closedTabs.acme?.map((tab) => tab.url)).toEqual(["/acme/terminal/t1"]);
    state().reopenClosedTab();
    expect(front().url).toBe("/acme/terminal/t1");
  });

  it("never closes the page: it goes home", () => {
    state().closeActiveTab();
    expect(urls()).toEqual(["/acme/chat?home=1"]);
  });

  it("has one back and forward for pages and tools", () => {
    go("/acme/inbox");
    open("/acme/terminal/t1");
    go("/acme/issues/MUL-1");
    state().goBack();
    expect(front().url).toBe("/acme/terminal/t1");
    state().goBack();
    expect(front().url).toBe("/acme/inbox");
    state().goForward();
    state().goForward();
    expect(front().url).toBe("/acme/issues/MUL-1");
    state().goToHistoryIndex(0);
    expect(front().url).toBe("/acme/issues");
    // A new page drops what was ahead.
    go("/acme/usage");
    expect(historyOf(state())).toMatchObject({ index: 1, stack: ["/acme/issues", "/acme/usage"] });
  });

  it("does not record an address that only replaces itself", () => {
    state().navigateActiveSession("/acme/issues?view=v1", { replace: true });
    expect(historyOf(state())?.stack ?? []).not.toContain("/acme/issues");
  });

  it("closes the other tools of the same project only", () => {
    const a = open("/acme/terminal/a");
    open("/acme/terminal/b");
    go("/acme/inbox");
    state().setViewProject("p1");
    open("/acme/terminal/c");
    state().closeOtherTabs(a);
    expect(urls()).toEqual(["/acme/inbox", "/acme/terminal/a", "/acme/terminal/c"]);
  });

  it("gives the tools of a deleted project back to no project", () => {
    state().setViewProject("p1");
    open("/acme/terminal/a");
    go("/acme/projects/p1");
    state().forgetProject("p1");
    expect(group().tabs.map((tab) => [tab.url, tab.projectId])).toEqual([
      ["/acme/issues", undefined],
      ["/acme/terminal/a", null],
    ]);
    expect(group().projectId).toBeNull();
  });
});
