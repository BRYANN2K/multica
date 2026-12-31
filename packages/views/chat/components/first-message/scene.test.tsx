import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePlaceStore } from "@multica/core/window";
import { DIVE_MS, THROUGH } from "../../../common/place/simulation";
import { FirstScene } from "./scene";
import type { FirstSceneProps } from "./scene-props";

vi.mock("../../../common/place", () => ({
  InlinePlace: ({ home }: { home: { soul: string } }) => <div data-testid="inline-place">{home.soul}</div>,
}));

const onArrived = vi.fn();
const props: FirstSceneProps = {
  soul: "Ada",
  effort: 0.6,
  picking: false,
  awake: false,
  beat: 0,
  boxTop: 400,
  leaving: false,
  framed: true,
  onArrived,
};

beforeEach(() => {
  vi.useFakeTimers();
  onArrived.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  usePlaceStore.setState({ home: null, live: false });
});

describe("the place behind the first message", () => {
  it("tells the window's place about itself, and leaves it when it goes", () => {
    const view = render(<FirstScene {...props} />);
    expect(usePlaceStore.getState().home).toMatchObject({ soul: "Ada", effort: 0.6, leaving: false });
    expect(usePlaceStore.getState().home).not.toHaveProperty("onArrived");
    view.rerender(<FirstScene {...props} effort={0.9} />);
    expect(usePlaceStore.getState().home?.effort).toBe(0.9);
    view.unmount();
    expect(usePlaceStore.getState().home).toBeNull();
  });

  it("draws its own place where no window lends one", () => {
    const view = render(<FirstScene {...props} framed={false} />);
    expect(view.getByTestId("inline-place")).toHaveTextContent("Ada");
    expect(usePlaceStore.getState().home).toBeNull();
  });

  it("waits for the crossing when the place is moving", () => {
    usePlaceStore.setState({ live: true });
    const view = render(<FirstScene {...props} />);
    view.rerender(<FirstScene {...props} leaving />);
    act(() => void vi.advanceTimersByTime(DIVE_MS * THROUGH - 50));
    expect(onArrived).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(60));
    expect(onArrived).toHaveBeenCalledTimes(1);
  });

  it("does not wait without a moving place: no WebGL2, reduced motion, turned off", () => {
    const view = render(<FirstScene {...props} />);
    view.rerender(<FirstScene {...props} leaving />);
    act(() => void vi.advanceTimersByTime(0));
    expect(onArrived).toHaveBeenCalledTimes(1);
  });

  it("says nothing more when it unmounts during the dive", () => {
    usePlaceStore.setState({ live: true });
    const view = render(<FirstScene {...props} leaving />);
    act(() => void vi.advanceTimersByTime(300));
    view.unmount();
    act(() => void vi.advanceTimersByTime(DIVE_MS));
    expect(onArrived).not.toHaveBeenCalled();
    expect(usePlaceStore.getState().home).toBeNull();
  });
});
