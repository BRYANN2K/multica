import { afterEach, beforeEach, expect, it, vi } from "vitest";

// The store reads and saves its tabs while its file loads, so each case loads
// the file again with something already saved.
beforeEach(() => vi.resetModules());
afterEach(() => localStorage.clear());

const tab = (id: string) => ({
  id, url: `/acme/${id}`, title: id, pinned: false, history: { stack: [`/acme/${id}`], index: 0 }, memento: { scroll: {}, view: {} },
});
const group = { activeTabId: "issues", recentTabIds: [], browsingHistory: [], browsingHistoryTitles: {}, tabs: [tab("issues"), tab("inbox")] };
const start = async (state: object, version: number) => {
  localStorage.setItem("multica_tabs", JSON.stringify({ state, version }));
  const { useTabStore } = await import("./tab-store");
  return useTabStore.getState().byWorkspace.acme!;
};

it("opens with the tabs that were saved", async () => {
  const { tabs, activeTabId } = await start({ activeWorkspaceSlug: "acme", byWorkspace: { acme: group } }, 5);
  expect([tabs.map(({ id }) => id), activeTabId]).toEqual([["issues", "inbox"], "issues"]);
});

it("opens with tabs saved by project", async () => {
  const other = { tabs: [tab("projects")], activeTabId: "projects", recentTabIds: [] };
  const { otherProjects } = await start({ activeWorkspaceSlug: "acme", byWorkspace: { acme: { ...group, projectId: "p1", otherProjects: { "": other } } } }, 5);
  expect(otherProjects?.[""]?.tabs.map(({ id }) => id)).toEqual(["projects"]);
});

it("opens with tabs saved by an older version", async () => {
  const old = (id: string) => ({ id, path: `/acme/${id}`, title: id, icon: "x", pinned: false });
  const { tabs } = await start({ activeWorkspaceSlug: "acme", byWorkspace: { acme: { activeTabId: "issues", tabs: [old("issues"), old("inbox")] } } }, 3);
  expect(tabs.map(({ id }) => id)).toEqual(["issues", "inbox"]);
});
