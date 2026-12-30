import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { usePlaceStore } from "@multica/core/window";
import { PlaceFrame } from "./place-frame";

vi.mock("@multica/core/paths", () => ({ useCurrentWorkspace: () => ({ id: "ws" }) }));
vi.mock("@multica/views/window", () => ({ usePlaceLight: () => "rebeccapurple" }));

const phase = (next: "off" | "first" | "leaving" | "landing") => act(() => usePlaceStore.getState().setPhase(next));

function frame(framed = true) {
  const view = render(
    <PlaceFrame framed={framed}>
      <main />
    </PlaceFrame>,
  );
  const root = view.container.firstElementChild as HTMLDivElement;
  return { ...view, root, layers: () => root.querySelectorAll("[data-slot=place-ground], [data-slot=place-veil]") };
}

beforeEach(() => {
  vi.useFakeTimers();
  usePlaceStore.setState({ host: null, phase: "off" });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("place frame", () => {
  it("lends the element behind the window, and takes it back", () => {
    const view = frame();
    expect(usePlaceStore.getState().host).toBe(view.root.querySelector("[data-slot=place-host]"));
    view.unmount();
    expect(usePlaceStore.getState().host).toBeNull();
  });

  it("wears the phase, and keeps landing until the last pane is uncovered", () => {
    const view = frame();
    phase("first");
    expect(view.root.dataset.place).toBe("first");
    expect(view.layers()).toHaveLength(2);
    expect(view.root.style.getPropertyValue("--place-light")).toBe("rebeccapurple");

    phase("leaving");
    expect(view.root.dataset.place).toBe("leaving");
    phase("landing");
    phase("off");
    expect(view.root.dataset.place).toBe("landing");

    act(() => void vi.advanceTimersByTime(500));
    expect(view.root.dataset.place).toBeUndefined();
    expect(view.layers()).toHaveLength(0);
    expect(view.root.style.getPropertyValue("--place-light")).toBe("");
    expect(view.root.className).toBe("flex h-screen");
  });

  it("leaves no trace at once when there is no landing", () => {
    const view = frame();
    phase("first");
    phase("off");
    expect(view.root.dataset.place).toBeUndefined();
    expect(view.layers()).toHaveLength(0);
  });

  it("does nothing outside the full window", () => {
    const view = frame(false);
    phase("first");
    expect(view.root.dataset.place).toBeUndefined();
    expect(view.root.querySelector("[data-slot=place-host]")).toBeNull();
    expect(usePlaceStore.getState().host).toBeNull();
  });
});
