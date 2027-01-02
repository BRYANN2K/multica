import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithI18n } from "../../test/i18n";
import { StudioDock, type DockProps } from "./dock";
import type { Studio } from "./use-studios";

const studio = (over: Partial<Studio>): Studio => ({
  key: "draft",
  workflowId: "wf-1",
  label: "Draft",
  known: false,
  category: "unstarted",
  icon: null,
  color: undefined,
  hex: null,
  total: 0,
  ...over,
});

const noop = () => {};

function mount(over: Partial<DockProps> = {}) {
  renderWithI18n(
    <StudioDock
      studios={null}
      lit="home"
      count={undefined}
      onHome={noop}
      onInbox={noop}
      onFactory={noop}
      onPipeline={noop}
      onStudio={noop}
      {...over}
    />,
  );
  // The two hidden rulers hold copies; only the visible row counts.
  const row = document.querySelector("[data-dock-row]")!;
  return [...row.querySelectorAll<HTMLButtonElement>("button")];
}

const ids = (buttons: HTMLButtonElement[]) => buttons.map((button) => button.dataset.dock);

describe("studio dock", () => {
  it("keeps Home, Inbox and the Factory without a pipeline, and no Issues without a tracker", () => {
    expect(ids(mount())).toEqual(["home", "inbox", "factory"]);
  });

  it("puts Issues after Inbox and the studios in order after Pipeline", () => {
    const onStudio = vi.fn();
    const buttons = mount({
      studios: [studio({}), studio({ key: "build", workflowId: "wf-2", label: "Build" })],
      issues: { label: "Issues", count: 3, countLabel: "3 free", onSelect: noop },
      lit: { studio: "build" },
      onStudio,
    });
    expect(ids(buttons)).toEqual(["home", "inbox", "issues", "pipeline", "studio:draft", "studio:build"]);
    expect(screen.getByRole("button", { name: "Issues, 3 free" })).toBeTruthy();
    expect(buttons.at(-1)!.getAttribute("aria-current")).toBe("page");
    expect(buttons.at(-1)!.querySelector("[data-slot=dock-bar]")).not.toBeNull();
    fireEvent.click(buttons.at(-1)!);
    expect(onStudio).toHaveBeenCalledWith(expect.objectContaining({ key: "build" }));
  });

  it("counts each studio's tasks and chains them with chevrons, colored only where one is", () => {
    const buttons = mount({
      studios: [studio({ total: 2, color: "#ff0000", known: true }), studio({ key: "build", workflowId: "wf-2", label: "Build" })],
      lit: "home",
    });
    expect(screen.getByRole("button", { name: "Draft, 2 tasks" })).toBeTruthy();
    expect(buttons.filter((button) => button.querySelector('[style*="color"]'))).toHaveLength(0);
    // One between the two studios, none before the first.
    expect(document.querySelectorAll("[data-dock-row] > .icon-chevron-right")).toHaveLength(1);
  });

  it("walks the entries with the arrows", () => {
    const [home, inbox] = mount();
    home!.focus();
    fireEvent.keyDown(home!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(inbox);
    fireEvent.keyDown(inbox!, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(home);
  });
});
