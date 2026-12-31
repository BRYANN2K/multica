import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { divePlace, onPlaceDive, usePlaceStore } from "@multica/core/window";
import { DIVE_MS, THROUGH } from "../../../common/place/simulation";
import { FirstScene, SLOW_SEND_MS } from "./scene";
import type { FirstSceneProps } from "./scene-props";

vi.mock("../../../common/place", () => ({
  InlinePlace: ({ home }: { home: { light: { letters: string } } }) => (
    <div data-testid="inline-place">{home.light.letters}</div>
  ),
}));

const onArrived = vi.fn();
const props: FirstSceneProps = {
  light: { letters: "Ada", seed: 0, weave: null, hue: 210 },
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
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "performance"],
  });
  // A clock at zero would read as "not sent".
  vi.advanceTimersByTime(1);
  onArrived.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  usePlaceStore.setState({ home: null, live: false, divedAt: 0, slow: false, lagged: false });
});

describe("the place behind the first message", () => {
  it("tells the window's place about itself, and leaves it when it goes", () => {
    const view = render(<FirstScene {...props} />);
    expect(usePlaceStore.getState().home).toMatchObject({ light: { letters: "Ada" }, effort: 0.6, leaving: false });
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

  const leave = () => {
    const view = render(<FirstScene {...props} />);
    view.rerender(<FirstScene {...props} leaving />);
    return view;
  };

  it("waits for the crossing, counted from the press of send", () => {
    usePlaceStore.setState({ live: true, divedAt: performance.now() });
    act(() => void vi.advanceTimersByTime(100));
    leave();
    act(() => void vi.advanceTimersByTime(DIVE_MS * THROUGH - 150));
    expect(onArrived).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(60));
    expect(onArrived).toHaveBeenCalledTimes(1);
    expect(usePlaceStore.getState().slow).toBe(false);
  });

  it("gives the crossing up when the send held the page too long, and only fades next time", () => {
    const given = vi.fn();
    const stop = onPlaceDive(given);
    usePlaceStore.setState({ live: true, divedAt: performance.now() });
    act(() => void vi.advanceTimersByTime(SLOW_SEND_MS + 50));
    leave();
    act(() => void vi.advanceTimersByTime(20));
    expect(given).toHaveBeenCalledWith(false);
    expect(onArrived).toHaveBeenCalled();
    expect(usePlaceStore.getState().slow).toBe(true);
    given.mockClear();
    divePlace();
    expect(given).not.toHaveBeenCalled();
    stop();
  });

  it("does not wait without a moving place: no WebGL2, reduced motion, turned off", () => {
    leave();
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
