// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { MACOS_TRAFFIC_LIGHT_POSITIONS } from "../window-theme";
import { setStudioTitleBar } from "./studio-title-bar";

describe("studio title bar", () => {
  it("lowers the traffic lights on macOS and puts them back", () => {
    const window = { isDestroyed: () => false, setWindowButtonPosition: vi.fn() };
    const { x, y } = MACOS_TRAFFIC_LIGHT_POSITIONS.main;
    setStudioTitleBar(window, true, "darwin");
    setStudioTitleBar(window, false, "darwin");
    expect(window.setWindowButtonPosition.mock.calls).toEqual([[{ x, y: y + 6 }], [{ x, y }]]);
  });

  it("leaves other systems alone", () => {
    const window = { isDestroyed: () => false, setWindowButtonPosition: vi.fn() };
    setStudioTitleBar(window, true, "win32");
    expect(window.setWindowButtonPosition).not.toHaveBeenCalled();
  });
});
