import { describe, expect, it, vi } from "vitest";
import { groundOf, setWindowGlass, windowGlassHandler } from "./window-glass";

const fake = (destroyed = false) => ({ isDestroyed: () => destroyed, setVibrancy: vi.fn(), setBackgroundColor: vi.fn() });

describe("window glass", () => {
  it("clears the window while the glass is on, and paints it again after", () => {
    const window = fake();
    setWindowGlass(window, true, "#111111", "darwin");
    expect(window.setVibrancy).toHaveBeenLastCalledWith("fullscreen-ui");
    expect(window.setBackgroundColor).toHaveBeenLastCalledWith("#00000000");
    // A mode change repaints every window: this one must stay clear.
    expect(groundOf(window, "#eeeeee")).toBe("#00000000");

    setWindowGlass(window, false, "#eeeeee", "darwin");
    expect(window.setVibrancy).toHaveBeenLastCalledWith(null);
    expect(window.setBackgroundColor).toHaveBeenLastCalledWith("#eeeeee");
    expect(groundOf(window, "#eeeeee")).toBe("#eeeeee");
  });

  it("does nothing twice, on another system, or on a closed window", () => {
    const window = fake();
    setWindowGlass(window, false, "#111111", "darwin");
    setWindowGlass(window, true, "#111111", "linux");
    expect(window.setVibrancy).not.toHaveBeenCalled();
    const closed = fake(true);
    setWindowGlass(closed, true, "#111111", "darwin");
    expect(closed.setVibrancy).not.toHaveBeenCalled();
  });

  it("ignores a sender it does not know and a value that is not a boolean", () => {
    const window = fake();
    windowGlassHandler(() => null, () => "#111111")({} as never, true);
    windowGlassHandler(() => window as never, () => "#111111")({} as never, "yes");
    expect(window.setVibrancy).not.toHaveBeenCalled();
  });
});
