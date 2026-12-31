import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { EffortSlider } from "./effort-slider";

vi.mock("@multica/core/appearance", () => ({ useReducedMotion: () => true }));

const levels = ["Low", "Medium", "High", "Extra high", "Max"].map((label) => ({
  value: label.toLowerCase(),
  label,
}));

function mount(value = "high") {
  const onChange = vi.fn();
  const view = render(
    <EffortSlider
      model="opus"
      title="Opus"
      levels={levels}
      value={value}
      restingLevel="medium"
      label="Effort"
      unsetLabel="CLI setting"
      startLabel="Faster"
      endLabel="Deeper"
      onChange={onChange}
    />,
  );
  return { ...view, onChange, slider: screen.getByRole("slider", { name: "Effort" }) };
}
const pointer = (el: Element, type: string, clientX: number) =>
  fireEvent(el, new MouseEvent(type, { bubbles: true, button: 0, clientX }));

describe("EffortSlider", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, width: 400 } as DOMRect);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("follows a drag, names each level on the way, and saves once on release", () => {
    const { slider, onChange } = mount();
    pointer(slider, "pointerdown", 200);
    pointer(slider, "pointermove", 290);
    expect(slider).toHaveAttribute("aria-valuetext", "Extra high");
    pointer(slider, "pointermove", 390);
    expect(slider).toHaveAttribute("aria-valuetext", "Max");
    expect(onChange).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(200); });
    pointer(slider, "pointerup", 390);
    expect(onChange).toHaveBeenCalledExactlyOnceWith("max");
  });

  it("takes the level that is clicked", () => {
    const { slider, onChange } = mount();
    pointer(slider, "pointerdown", 95);
    pointer(slider, "pointerup", 95);
    expect(onChange).toHaveBeenCalledExactlyOnceWith("medium");
  });

  it("saves nothing when the drag is cancelled or ends where it began", () => {
    const { slider, onChange } = mount();
    pointer(slider, "pointerdown", 200);
    pointer(slider, "pointermove", 390);
    pointer(slider, "pointercancel", 390);
    expect(slider).toHaveAttribute("aria-valuetext", "High");
    pointer(slider, "pointerdown", 200);
    pointer(slider, "pointerup", 200);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("walks with the arrow keys and saves only the level they stop on", () => {
    const { slider, onChange } = mount("low");
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(slider).toHaveAttribute("aria-valuetext", "High");
    expect(onChange).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(500); });
    expect(onChange).toHaveBeenCalledExactlyOnceWith("high");
  });

  it("still saves when the menu closes right after a key", () => {
    const { slider, onChange, unmount } = mount("low");
    fireEvent.keyDown(slider, { key: "End" });
    unmount();
    expect(onChange).toHaveBeenCalledExactlyOnceWith("max");
  });

  it("rests unlit on the model's own default while no level is set", () => {
    const { slider, container } = mount("");
    expect(slider).toHaveAttribute("aria-valuetext", "CLI setting");
    expect(slider).toHaveAttribute("aria-valuenow", "1");
    expect(container.querySelector("[data-lit]")).toBeNull();
  });

  it("keeps the same body when the next model has no effort to set, and when one has again", () => {
    const { container, rerender } = mount();
    const props = { title: "Next", value: "", label: "Effort", unsetLabel: "CLI setting", startLabel: "Faster", endLabel: "Deeper", noneLabel: "Sets its own", onChange: vi.fn() };
    const body = container.querySelector("canvas");
    rerender(<EffortSlider {...props} model="swe" levels={[]} />);
    expect(container.querySelector("canvas")).toBe(body);
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.getByText("Sets its own")).toHaveAttribute("aria-hidden", "false");
    expect(screen.queryByText("CLI setting")).toBeNull();
    rerender(<EffortSlider {...props} model="opus" levels={levels} value="low" />);
    expect(container.querySelector("canvas")).toBe(body);
    expect(screen.getByRole("slider", { name: "Effort" })).toHaveAttribute("aria-valuetext", "Low");
  });
});
