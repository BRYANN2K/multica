import { beforeEach, describe, expect, it, vi } from "vitest";
import { reachableTabs, closeTabOf } from "@/fork/shared/open-tab";
import { issueTabDraft, openIssueTab } from "./issue-tabs";
import { allTabs, currentProjectId, openTabCounts, projectOfUrl } from "./project-tabs";
import { getActiveTab, mergePersistedTabs, useTabStore } from "./tab-store";

const store = () => useTabStore.getState();
const group = () => store().byWorkspace.acme!;
const urls = () => group().tabs.map((tab) => tab.url);
const front = () => getActiveTab(store())!;

beforeEach(() => {
  store().reset();
  store().switchWorkspace("acme");
});

describe("tabs belong to a project", () => {
  it("shows the tabs of the chosen project, and gives the others back as they were", () => {
    store().openTab("/acme/inbox", "", { activate: true });
    store().showProject("p1");
    expect(urls()).toEqual(["/acme/projects/p1"]);
    store().openTab("/acme/issues/ACM-1", "", { activate: true });
    store().openTab("/acme/issues/ACM-2", "");
    store().showProject("p2");
    expect(urls()).toEqual(["/acme/projects/p2"]);

    store().showProject("p1");
    expect(urls()).toEqual(["/acme/projects/p1", "/acme/issues/ACM-1", "/acme/issues/ACM-2"]);
    expect(front().url).toBe("/acme/issues/ACM-1");
    store().showProject(null);
    expect(front().url).toBe("/acme/inbox");
    expect([...openTabCounts(group())]).toEqual([[null, 2], ["p2", 1], ["p1", 3]]);
  });

  it("keeps the page it was opened from one step back", () => {
    store().navigateActiveSession("/acme/projects");
    store().showProject("p1");
    store().goBack();
    expect(front().url).toBe("/acme/projects");
    expect(currentProjectId(group())).toBe("p1");
  });

  it("never steps back to a page that lives in another tab", () => {
    store().openTab("/acme/browser/b-1?url=http://localhost:1", "", { activate: true });
    store().showProject("p1");
    expect(front().history).toEqual({ stack: ["/acme/projects/p1"], index: 0 });
    closeTabOf("browser", "b-1");
    expect(reachableTabs("browser")).toEqual(new Map());
  });

  it("opens a deeper page of a project in its own tab there", () => {
    store().showProject("p1");
    store().showProject(null);
    store().showProject("p1", "/acme/projects/p1/chat/s1");
    expect(urls()).toEqual(["/acme/projects/p1", "/acme/projects/p1/chat/s1"]);
    expect(front().url).toBe("/acme/projects/p1/chat/s1");
  });

  it("goes back to the workspace when the last tab of a project closes, and reopens it there", () => {
    store().showProject("p1");
    store().closeActiveTab();
    expect(currentProjectId(group())).toBeNull();
    expect([...openTabCounts(group()).keys()]).toEqual([null]);
    store().reopenClosedTab();
    expect(currentProjectId(group())).toBe("p1");
    expect(urls()).toEqual(["/acme/projects/p1"]);
  });

  it("reaches a waiting tab without changing what is on screen, until it is activated", () => {
    store().showProject("p1");
    const terminal = store().openTab("/acme/terminal/t-1?target=x", "", { activate: true });
    const other = store().openTab("/acme/terminal/t-2?target=x", "");
    store().showProject(null);
    expect([...reachableTabs("terminal").keys()]).toEqual(["t-1", "t-2"]);

    store().updateTab(terminal, { title: "Shell" });
    store().commitScrollMemento(terminal, "/acme/terminal/t-1", { main: { top: 40, height: 100 } });
    closeTabOf("terminal", "t-2");
    expect(currentProjectId(group())).toBeNull();
    expect(allTabs(group()).some((tab) => tab.id === other)).toBe(false);

    store().setActiveTab(terminal);
    expect(currentProjectId(group())).toBe("p1");
    expect(front()).toMatchObject({ title: "Shell", memento: { scroll: { "/acme/terminal/t-1::main": { top: 40 } } } });
  });

  it("starts a new task in the project whose tabs are open", () => {
    openIssueTab();
    expect(issueTabDraft(front().url).getState().draft.projectId).toBeUndefined();
    store().showProject("p1");
    openIssueTab();
    expect(issueTabDraft(front().url).getState().draft.projectId).toBe("p1");
  });

  it("moves a tab to another project without following it", () => {
    const moved = store().openTab("/acme/issues/ACM-1", "", { activate: true });
    store().moveTabToProject(moved, "p1");
    expect(currentProjectId(group())).toBeNull();
    expect(urls()).toEqual(["/acme/issues"]);
    store().moveTabToProject(group().tabs[0]!.id, "p1");
    expect(currentProjectId(group())).toBe("p1");
    expect(urls()).toEqual(["/acme/issues/ACM-1", "/acme/issues"]);
    for (const tab of group().tabs) store().moveTabToProject(tab.id, null);
    expect(currentProjectId(group())).toBeNull();
    expect([...openTabCounts(group()).keys()]).toEqual([null]);
  });

  it("keeps the other tabs of a project that is gone", () => {
    store().showProject("p1");
    store().openTab("/acme/issues/ACM-1", "", { activate: true });
    store().forgetProject("p1");
    expect(currentProjectId(group())).toBeNull();
    expect(urls()).toEqual(["/acme/issues", "/acme/issues/ACM-1"]);

    store().showProject("p2");
    store().showProject("p3");
    store().forgetProject("p2");
    expect(currentProjectId(group())).toBe("p3");
    expect([...openTabCounts(group()).keys()]).toEqual(["p3", null]);
  });

  it("survives a restart, and drops what it cannot trust", () => {
    store().showProject("p1");
    store().openTab("/acme/issues/ACM-1", "", { activate: true });
    store().showProject("p2");
    const { byWorkspace, activeWorkspaceSlug } = JSON.parse(JSON.stringify(store()));
    const restore = (state: unknown) =>
      mergePersistedTabs(state, { activeWorkspaceSlug: null, byWorkspace: {} as ReturnType<typeof store>["byWorkspace"] }).byWorkspace.acme!;
    const restored = restore({ byWorkspace, activeWorkspaceSlug });
    expect(currentProjectId(restored)).toBe("p2");
    expect(restored.otherProjects!.p1).toMatchObject({
      tabs: [{ url: "/acme/projects/p1" }, { url: "/acme/issues/ACM-1", resourceKey: "/acme/issues/ACM-1" }],
    });

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    byWorkspace.acme.otherProjects = { p1: { tabs: [{ id: "x", url: "/other/issues", title: "" }] }, p4: null, p5: { tabs: 3 } };
    expect(restore({ byWorkspace, activeWorkspaceSlug }).otherProjects).toEqual({});
    warn.mockRestore();
  });
});

it("knows the project a page is about", () => {
  expect(projectOfUrl("/acme/projects/p1")).toEqual({ projectId: "p1", bare: true });
  expect(projectOfUrl("/acme/projects/p1?tab=files")).toEqual({ projectId: "p1", bare: false });
  expect(projectOfUrl("/acme/projects")).toBeNull();
  expect(projectOfUrl("/acme/issues/ACM-1")).toBeNull();
});
