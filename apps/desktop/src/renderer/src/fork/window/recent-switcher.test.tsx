import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setHomeLeads } from "@/stores/home-url";
import { useTabStore } from "@/stores/tab-store";
import { I18nProvider } from "@multica/core/i18n/react";
import { RESOURCES } from "@multica/views/locales";

vi.mock("@multica/views/layout", () => ({
  ResourceLeadingVisual: () => null,
  useTabPresentation: (url: string) => ({ visual: {}, title: url }),
}));

import { RecentSwitcher } from "./recent-switcher";

const front = () => {
  const group = useTabStore.getState().byWorkspace.acme!;
  return group.tabs.find((tab) => tab.id === group.activeTabId)!.url;
};

beforeEach(() => {
  localStorage.clear();
  useTabStore.setState({ activeWorkspaceSlug: null, byWorkspace: {} });
  useTabStore.getState().switchWorkspace("acme", "/acme/issues");
  setHomeLeads(true);
  useTabStore.getState().setWindowed(true);
  useTabStore.getState().navigateActiveSession("/acme/issues/AC-1");
  useTabStore.getState().navigateActiveSession("/acme/issues/AC-2");
});
afterEach(() => setHomeLeads(false));

const mount = () =>
  render(
    <I18nProvider locale="en" resources={RESOURCES}>
      <QueryClientProvider client={new QueryClient()}>
        <RecentSwitcher />
      </QueryClientProvider>
    </I18nProvider>,
  );
const tab = (shiftKey = false) => fireEvent.keyDown(window, { key: "Tab", ctrlKey: true, shiftKey });
const chosen = () => screen.getByRole("option", { selected: true }).textContent;

describe("RecentSwitcher", () => {
  it("starts on the page before and goes there when Ctrl is released", () => {
    mount();
    act(() => void tab());
    expect(chosen()).toBe("/acme/issues/AC-1");
    act(() => void tab());
    expect(chosen()).toBe("/acme/issues");
    act(() => void tab(true));
    act(() => void fireEvent.keyUp(window, { key: "Control" }));
    expect(front()).toBe("/acme/issues/AC-1");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("changes nothing on Escape, and comes back to the page from a tool", () => {
    mount();
    act(() => void tab());
    act(() => void fireEvent.keyDown(window, { key: "Escape" }));
    act(() => void fireEvent.keyUp(window, { key: "Control" }));
    expect(front()).toBe("/acme/issues/AC-2");

    act(() => void useTabStore.getState().openTab("/acme/terminal/t1", "", { activate: true }));
    act(() => void tab());
    expect(chosen()).toBe("/acme/issues/AC-2");
    act(() => void fireEvent.keyUp(window, { key: "Control" }));
    expect(front()).toBe("/acme/issues/AC-2");
  });
});
