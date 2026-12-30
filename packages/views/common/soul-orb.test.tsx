import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppearanceStore } from "@multica/core/appearance";
import { SoulOrb } from "./soul-orb";

/** Just enough of a 2D context for a light to draw on. */
function fakeContext() {
  return new Proxy(
    {},
    {
      get: (target: Record<string, unknown>, key: string) =>
        key in target ? target[key] : (target[key] = vi.fn(() => ({ addColorStop: vi.fn() }))),
      set: (target: Record<string, unknown>, key: string, value) => {
        target[key] = value;
        return true;
      },
    },
  ) as unknown as CanvasRenderingContext2D;
}

let frames: FrameRequestCallback[] = [];

function runFrames(count: number) {
  for (let i = 1; i <= count; i++) {
    const queued = frames;
    frames = [];
    act(() => queued.forEach((frame) => frame(i * 40)));
  }
}

beforeEach(() => {
  frames = [];
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(fakeContext as never);
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((frame) => frames.push(frame));
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {
    frames = [];
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  useAppearanceStore.setState({ reduceMotion: false });
});

describe("SoulOrb", () => {
  it("asks for no frame at rest", () => {
    const { unmount } = render(<SoulOrb name="Ada" effort={0.5} size={40} />);
    expect(frames).toHaveLength(0);
    unmount();
  });

  it("loops while working and stops once it is done", () => {
    const { rerender, unmount } = render(<SoulOrb name="Ada" effort={0.5} activity="thinking" size={40} />);
    runFrames(5);
    expect(frames).toHaveLength(1);
    rerender(<SoulOrb name="Ada" effort={0.5} activity="done" size={40} />);
    runFrames(120);
    expect(frames).toHaveLength(0);
    unmount();
  });

  it("asks for no frame with reduced motion", () => {
    useAppearanceStore.setState({ reduceMotion: true });
    const { rerender, unmount } = render(<SoulOrb name="Ada" effort={0.5} activity="searching" size={40} />);
    rerender(<SoulOrb name="Ada" effort={1} activity="running" beat={1} size={40} />);
    expect(frames).toHaveLength(0);
    unmount();
  });

  it("wakes for a beat at rest and goes back to sleep", () => {
    const { rerender, unmount } = render(<SoulOrb name="Ada" effort={null} size={40} />);
    rerender(<SoulOrb name="Ada" effort={null} beat={1} size={40} />);
    expect(frames).toHaveLength(1);
    runFrames(60);
    expect(frames).toHaveLength(0);
    unmount();
  });
});
