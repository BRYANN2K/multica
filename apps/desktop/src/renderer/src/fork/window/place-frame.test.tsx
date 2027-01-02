import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { useChatLookStore } from "@multica/core/chat/look-store";
import { usePlaceStore } from "@multica/core/window";
import { PlaceFrame } from "./place-frame";

const front = vi.hoisted(() => ({ url: "/acme/chat?home=1" }));
vi.mock("@/stores/tab-store", async (original) => ({
  ...(await original<typeof import("@/stores/tab-store")>()),
  useActiveTabUrl: () => front.url,
}));
vi.mock("@multica/core/paths", async (original) => ({
  ...(await original<typeof import("@multica/core/paths")>()),
  useCurrentWorkspace: () => ({ id: "ws" }),
}));
const at = vi.hoisted(() => ({ lit: null as null | { studio: string } }));
vi.mock("./studio", () => ({
  useStudio: () => ({
    shown: { projectId: "p1", studios: [{ key: "shape", color: "#123456" }, { key: "build" }] },
    lit: at.lit,
  }),
}));
vi.mock("@multica/views/window/studio", async (original) => ({
  ...(await original<typeof import("@multica/views/window/studio")>()),
  StudioBeats: ({ projectId }: { projectId: string }) => <span data-testid="studio-beats">{projectId}</span>,
}));
vi.mock("@multica/views/common/place", () => ({
  WindowPlace: () => <span data-testid="window-place" />,
  PlaceBeats: ({ wsId }: { wsId: string }) => <span data-testid="place-beats">{wsId}</span>,
}));

const phase = (next: "off" | "first" | "leaving" | "landing") => act(() => usePlaceStore.getState().setPhase(next));

const tree = (framed: boolean) => (
  <PlaceFrame framed={framed}>
    <main />
  </PlaceFrame>
);

function frame(framed = true) {
  const view = render(tree(framed));
  const root = view.container.firstElementChild as HTMLDivElement;
  return { ...view, root, ground: () => root.querySelector("[data-slot=place-ground]") };
}

beforeEach(() => {
  vi.useFakeTimers();
  front.url = "/acme/chat?home=1";
  usePlaceStore.setState({ host: null, phase: "off", order: "home" });
  useChatLookStore.setState({ firstScene: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("place frame", () => {
  it("says the lit studio's color on the document in the Studio frame only, and takes it back", () => {
    const accent = () => document.documentElement.style.getPropertyValue("--studio-accent");
    const studio = (on: boolean) => (
      <PlaceFrame framed studio={on}>
        <main />
      </PlaceFrame>
    );
    at.lit = { studio: "shape" };
    const view = render(studio(true));
    expect(accent()).toBe("#123456");
    at.lit = null;
    view.rerender(studio(true));
    expect(accent()).toBe("");
    at.lit = { studio: "shape" };
    view.rerender(studio(false));
    expect(accent()).toBe("");
    at.lit = null;
  });

  it("lends the element behind the window, draws the place in it, and takes it back", () => {
    const view = frame();
    const host = view.root.querySelector("[data-slot=place-host]");
    expect(usePlaceStore.getState().host).toBe(host);
    expect(host).toContainElement(screen.getByTestId("window-place"));
    expect(view.ground()).not.toBeNull();
    expect(view.root.hasAttribute("data-place-matter")).toBe(true);
    expect(screen.getByTestId("place-beats")).toHaveTextContent("ws");
    view.unmount();
    expect(usePlaceStore.getState().host).toBeNull();
  });

  it("orders the floor for the mode in front", () => {
    const view = frame();
    for (const [url, order] of [
      ["/acme/issues", "tasks"],
      ["/acme/chat", "chat"],
      ["/acme/chat?home=1", "home"],
    ] as const) {
      front.url = url;
      view.rerender(tree(true));
      expect(usePlaceStore.getState().order).toBe(order);
    }
  });

  it("gives a studio in front the floor of its rank, in the Studio frame only", () => {
    front.url = "/acme/factory?project=p1";
    at.lit = { studio: "build" };
    const studio = (
      <PlaceFrame framed studio>
        <main />
      </PlaceFrame>
    );
    const view = render(studio);
    expect(view.container.firstElementChild).toHaveAttribute("data-frame", "studio");
    expect(usePlaceStore.getState().order).toBe("review");
    expect(screen.getByTestId("studio-beats")).toHaveTextContent("p1");
    at.lit = null;
    view.rerender(
      <PlaceFrame framed>
        <main />
      </PlaceFrame>,
    );
    expect(usePlaceStore.getState().order).toBe("tasks");
    expect(screen.queryByTestId("studio-beats")).toBeNull();
  });

  it("leaves the frame opaque when the background is off", () => {
    useChatLookStore.setState({ firstScene: false });
    const view = frame();
    expect(view.ground()).toBeNull();
    expect(view.root.hasAttribute("data-place-matter")).toBe(false);
    expect(screen.queryByTestId("place-beats")).toBeNull();
    expect(view.root.className).toBe("flex h-screen");
  });

  it("wears the phase, and keeps landing until the frame is back", () => {
    const view = frame();
    phase("first");
    expect(view.root.dataset.place).toBe("first");
    phase("leaving");
    expect(view.root.dataset.place).toBe("leaving");
    phase("landing");
    phase("off");
    expect(view.root.dataset.place).toBe("landing");
    act(() => void vi.advanceTimersByTime(640));
    expect(view.root.dataset.place).toBeUndefined();
  });

  it("leaves no phase behind when there is no landing", () => {
    const view = frame();
    phase("first");
    phase("off");
    expect(view.root.dataset.place).toBeUndefined();
  });

  it("does nothing outside the full window", () => {
    const view = frame(false);
    phase("first");
    expect(view.root.dataset.place).toBeUndefined();
    expect(view.root.querySelector("[data-slot=place-host]")).toBeNull();
    expect(view.ground()).toBeNull();
    expect(usePlaceStore.getState().host).toBeNull();
  });

  it("marks the document while the Studio frame stands, for what opens over it", () => {
    const at = () => document.documentElement.dataset.windowFrame;
    const view = render(<PlaceFrame framed studio><main /></PlaceFrame>);
    expect(at()).toBe("studio");
    view.rerender(tree(true));
    expect(at()).toBeUndefined();
  });
});
