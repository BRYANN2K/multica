import { mockSidebarPanel, renderIssueDetail, resetIssueDetailTestState } from "../../../test/issue-detail-harness";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useWindowStore } from "@multica/core/window";
import enIssues from "../../../locales/en/issues.json";

const host = vi.hoisted(() => ({ on: false }));
vi.mock("../../../window/window-host", async (original) => ({
  ...(await original<object>()),
  useWindowHost: () => (host.on ? {} : null),
}));

const column = () => document.querySelector("[data-sidebar-scroller]")!;
const toggle = () => screen.findByRole("button", { name: enIssues.detail.sidebar_tooltip });

describe("the page's own column in the full-window layout", () => {
  beforeEach(() => {
    resetIssueDetailTestState();
    useWindowStore.setState({ enabled: true, panelOpen: true });
  });

  it("is closed beside the window's panel, and its button still opens it", async () => {
    host.on = true;
    mockSidebarPanel.collapsed = true;
    renderIssueDetail();
    const button = await toggle();
    expect(column().hasAttribute("inert")).toBe(true);
    fireEvent.click(button);
    await waitFor(() => expect(column().hasAttribute("inert")).toBe(false));
  });

  it("stays open where no panel stands beside it", async () => {
    host.on = false;
    renderIssueDetail();
    await toggle();
    expect(column().hasAttribute("inert")).toBe(false);
  });
});
