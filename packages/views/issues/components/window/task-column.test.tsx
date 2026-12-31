import { mockSidebarPanel, renderIssueDetail, resetIssueDetailTestState } from "../../../test/issue-detail-harness";
import { act, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useColumnStore } from "@multica/core/panel";
import { useWindowStore } from "@multica/core/window";
import enIssues from "../../../locales/en/issues.json";
import enTasks from "../../../locales/en/tasks.json";

const host = vi.hoisted(() => ({ on: false }));
vi.mock("../../../window/window-host", async (original) => ({
  ...(await original<object>()),
  useWindowHost: () =>
    host.on ? { place: { kind: "issue", id: "issue-1", projectId: null }, open: vi.fn(), terminals: [], stopTerminal: vi.fn() } : null,
}));

// The views asked to the agent have tests of their own, and need the chat.
vi.mock("../../../panel/right-panel", () => ({ RightPanel: () => null }));

// The test DOM is 1024 wide, where the column lies over the page: say which width is meant.
const screenSize = { narrow: false };
window.matchMedia = (query: string) =>
  ({
    matches: screenSize.narrow && query === "(max-width: 1024px)",
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }) as MediaQueryList;

const column = () => document.querySelector("[data-sidebar-scroller]")!;
const toggle = () => screen.queryByRole("button", { name: enIssues.detail.sidebar_tooltip });

describe("the column of a task's page in the full window", () => {
  beforeEach(() => {
    resetIssueDetailTestState();
    useWindowStore.setState({ enabled: true });
    useColumnStore.setState({ open: true, overOpen: false, folded: {} });
    localStorage.clear();
    screenSize.narrow = false;
  });

  it("is the one the window's control opens, with no second button on the page", async () => {
    host.on = true;
    renderIssueDetail();
    await screen.findByText(enIssues.detail.section_properties);
    expect(toggle()).toBeNull();
    expect(column().hasAttribute("inert")).toBe(false);

    act(() => useColumnStore.getState().setOpen(false));
    await waitFor(() => expect(column().hasAttribute("inert")).toBe(true));
    // The stand-in panel does not know it was closed: say so.
    mockSidebarPanel.collapsed = true;
    act(() => useColumnStore.getState().setOpen(true));
    await waitFor(() => expect(column().hasAttribute("inert")).toBe(false));
  });

  it("opens as it was left", async () => {
    host.on = true;
    mockSidebarPanel.collapsed = true;
    useColumnStore.setState({ open: false });
    renderIssueDetail();
    await waitFor(() => expect(column()).not.toBeNull());
    expect(column().hasAttribute("inert")).toBe(true);
  });

  it("lies over a narrow page, closed until asked for, without moving the remembered choice", async () => {
    host.on = true;
    screenSize.narrow = true;
    renderIssueDetail();
    await waitFor(() => expect(column()).not.toBeNull());
    expect(column().hasAttribute("inert")).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();

    act(() => useColumnStore.getState().setOverOpen(true));
    expect(await screen.findByRole("dialog", { name: enTasks.task.column })).toHaveTextContent(enIssues.detail.section_properties);
    expect(useColumnStore.getState().open).toBe(true);
  });

  it("leaves the page its own sidebar and button outside the window", async () => {
    host.on = false;
    useColumnStore.setState({ open: false });
    renderIssueDetail();
    await waitFor(() => expect(toggle()).not.toBeNull());
    expect(column().hasAttribute("inert")).toBe(false);
  });
});
