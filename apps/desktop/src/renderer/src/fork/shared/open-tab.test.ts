import { beforeEach, describe, expect, it } from "vitest";
import { useTabStore } from "@/stores/tab-store";
import { browserUrl, openBrowser, openLink } from "./open-tab";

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

describe("openLink", () => {
  beforeEach(() => {
    useTabStore.setState({ activeWorkspaceSlug: null, byWorkspace: {} });
    useTabStore.getState().switchWorkspace("acme", "/acme/issues");
  });
  const pages = () => group().tabs.filter((tab) => tab.url.includes("/browser/"));

  it("opens a page once, and goes back to its tab after that", () => {
    openLink({ url: "https://example.com/a" });
    const first = front().id;
    openLink({ url: "https://example.com/b" });
    expect(front().id).not.toBe(first);
    openLink({ url: "https://example.com/a" });
    expect(front().id).toBe(first);
    expect(pages()).toHaveLength(2);
  });

  it("goes to the tab on a local server, wherever it is on it", () => {
    openBrowser("http://localhost:4300/canvas/1", "b-1");
    useTabStore.getState().openTab("/acme/projects", "", { activate: true });
    openLink({ url: "http://localhost:4300" });
    expect(front().url).toContain("/browser/b-1");
    openLink({ url: "http://localhost:4300/settings" });
    expect(pages()).toHaveLength(2);
  });

  it("keeps what is on screen when asked to open behind", () => {
    openLink({ url: "https://example.com", background: true });
    expect(front().url).toBe("/acme/issues");
    expect(pages()).toHaveLength(1);
  });

  it("leaves an agent's page to the agent", () => {
    openBrowser("https://example.com/", "b-9", "Skippy");
    openLink({ url: "https://example.com/" });
    expect(pages()).toHaveLength(2);
    expect(front().url).not.toContain("b-9");
  });

  it("ignores what is not a web page", () => {
    openLink({ url: "file:///etc/hosts" });
    expect(pages()).toHaveLength(0);
  });
});
