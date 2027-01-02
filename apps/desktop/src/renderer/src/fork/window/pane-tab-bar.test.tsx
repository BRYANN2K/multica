import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { I18nProvider } from "@multica/core/i18n/react";
import { useWindowStore } from "@multica/core/window";
import { RESOURCES } from "@multica/views/locales";
import { PaneTabBar } from "./pane-tab-bar";

const shown = vi.hoisted(() => ({ tabs: [] as { id: string; url: string; title: string }[] }));
vi.mock("./frame", () => ({
  useBesideTab: () => null,
  useBesideTabs: () => [],
  useLeftTabs: () => shown.tabs,
  useOnHome: () => false,
  useScope: () => "acme/",
}));
vi.mock("@/stores/tab-store", async (original) => ({
  ...(await original<typeof import("@/stores/tab-store")>()),
  useActiveGroup: () => ({ activeTabId: "a" }),
}));

const page = { id: "a", url: "/acme/inbox", title: "Inbox" };
const tool = { id: "b", url: "/acme/terminal/t1", title: "Terminal" };

const strip = () =>
  render(
    <I18nProvider locale="en" resources={RESOURCES}>
      <PaneTabBar pane="left" />
    </I18nProvider>,
  ).container.querySelector("[data-slot=pane-left-tabs]");

describe("pane tab bar", () => {
  beforeEach(() => useWindowStore.setState({ frame: "studio" }));

  it("draws no strip for one page in the Studio frame, whose dock names it", () => {
    shown.tabs = [page];
    expect(strip()).toBeNull();
    useWindowStore.setState({ frame: "standard" });
    expect(strip()).not.toBeNull();
  });

  it("keeps the strip for a tool, or several tabs", () => {
    shown.tabs = [page, tool];
    expect(strip()).not.toBeNull();
  });

  it("does not list the tools of a task, which its page shows, unless one is in front", () => {
    const own = { id: "b", url: "/acme/terminal/task-1f", title: "Terminal" };
    shown.tabs = [page, own];
    expect(strip()).toBeNull();
    useWindowStore.setState({ frame: "standard" });
    expect(strip()?.textContent).toContain("Terminal");
    useWindowStore.setState({ frame: "studio" });
    shown.tabs = [{ ...own, id: "a" }];
    expect(strip()?.textContent).toContain("Terminal");
  });
});
