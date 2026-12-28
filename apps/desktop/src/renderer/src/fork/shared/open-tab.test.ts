import { beforeEach, describe, expect, it } from "vitest";
import { useTabStore } from "@/stores/tab-store";
import { browserUrl, openBrowser } from "./open-tab";

const group = () => useTabStore.getState().byWorkspace.acme!;
const front = () => group().tabs.find((tab) => tab.id === group().activeTabId)!;

describe("openBrowser", () => {
  beforeEach(() => {
    useTabStore.setState({ activeWorkspaceSlug: null, byWorkspace: {} });
    useTabStore.getState().switchWorkspace("acme", "/acme/issues");
  });

  it("opens a person's page in front", () => {
    openBrowser("http://localhost:3000", "b-1");
    expect(front().url).toContain("/acme/browser/b-1");
  });

  it("opens an agent's page behind, under its name", () => {
    openBrowser("http://localhost:3000", "b-2", "Skippy");
    expect(front().url).toBe("/acme/issues");
    expect(group().tabs.some((tab) => tab.url === browserUrl("acme", "b-2", "http://localhost:3000", "Skippy"))).toBe(true);
  });

  it("brings an agent's page to the front when asked, without a second tab", () => {
    openBrowser("http://localhost:3000", "b-3", "Skippy");
    openBrowser("http://localhost:3000/next", "b-3");
    expect(front().url).toContain("/acme/browser/b-3");
    expect(group().tabs).toHaveLength(2);
  });
});
