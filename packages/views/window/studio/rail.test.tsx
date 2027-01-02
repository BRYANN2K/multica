import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithI18n } from "../../test/i18n";
import { StudioRail, type RailItem } from "./rail";

const item = (id: string, over: Partial<RailItem> = {}): RailItem => ({ id, label: id, icon: <i />, onSelect: vi.fn(), ...over });

describe("studio rail", () => {
  it("says what is lit, and what changed or runs, in words too", () => {
    renderWithI18n(
      <StudioRail
        items={[
          item("sheet", { lit: true }),
          item("changes", { count: 120, notice: "120 changed files" }),
          item("terminal", { dot: "live", notice: "running" }),
        ]}
      />,
    );
    expect(screen.getByRole("button", { name: "sheet" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "changes, 120 changed files" })).toHaveTextContent("99+");
    expect(screen.getByRole("button", { name: "terminal, running" }).querySelector("[data-rail-dot=live]")).not.toBeNull();
  });

  it("is walked with the arrows, around its ends", () => {
    const items = [item("a"), item("b"), item("c")];
    renderWithI18n(<StudioRail items={items} />);
    const button = (name: string) => screen.getByRole("button", { name });
    button("a").focus();
    fireEvent.keyDown(button("a"), { key: "ArrowUp" });
    expect(button("c")).toHaveFocus();
    fireEvent.keyDown(button("c"), { key: "ArrowDown" });
    expect(button("a")).toHaveFocus();
    fireEvent.click(button("b"));
    expect(items[1]!.onSelect).toHaveBeenCalledOnce();
  });
});
