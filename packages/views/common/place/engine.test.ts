import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlaceHome } from "@multica/core/window";
import { mountPlace, type PlaceInput, type PlaceOptions } from "./engine";

const gpu = vi.hoisted(() => ({ draws: 0, width: 0, scrollY: 0, scrollCalls: 0, masks: 0 }));
vi.mock("./renderer", () => ({
  Renderer: class {
    setBody() {}
    setMask() {
      gpu.masks++;
    }
    setScroll(_x: number, y: number) {
      gpu.scrollY = y;
      gpu.scrollCalls++;
    }
    setMaskBlend() {}
    draw(_frame: unknown, _ratio: number, pane: { width: number } | null) {
      gpu.draws++;
      gpu.width = pane?.width ?? 0;
    }
    dispose() {}
  },
}));

const idle: PlaceInput = { order: "chat", shrine: false, home: null, strength: 0.6, speed: 1 };
const light = { letters: "Ada", seed: 0, weave: null, hue: 210 };
const home: PlaceHome = { light, effort: 0.6, picking: false, awake: false, beat: 0, boxTop: 400, leaving: false };
const onHome: PlaceInput = { ...idle, order: "home", shrine: true, home };

let host: HTMLDivElement;
let visibility: DocumentVisibilityState;
let webgl: boolean;

const show = (next: DocumentVisibilityState) => {
  visibility = next;
  document.dispatchEvent(new Event("visibilitychange"));
};

const mount = (input: PlaceInput, over: Partial<PlaceOptions> = {}) =>
  mountPlace(host, input, { read: () => host.parentElement, self: host, still: false, ...over });

/** Frames drawn over `ms`. */
const during = (ms: number) => {
  const before = gpu.draws;
  vi.advanceTimersByTime(ms);
  return gpu.draws - before;
};

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame", "performance"],
  });
  gpu.draws = 0;
  gpu.scrollY = 0;
  gpu.scrollCalls = 0;
  gpu.masks = 0;
  webgl = true;
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((kind: string) =>
    kind === "webgl2" && webgl ? { getExtension: () => null } : null) as never);
  host = document.createElement("div");
  Object.defineProperties(host, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
  document.body.append(host);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("the place on a screen", () => {
  it("leaves a plain ground without WebGL2", () => {
    webgl = false;
    const onLive = vi.fn();
    const place = mount(onHome, { onLive });
    expect(onLive).toHaveBeenLastCalledWith(false);
    expect(host.querySelector("canvas")).toBeNull();
    expect(() => {
      place.update(idle);
      place.beat({ kind: "step" });
      place.dispose();
    }).not.toThrow();
    expect(during(1000)).toBe(0);
  });

  it("draws at most thirty times a second at rest", () => {
    const place = mount(idle);
    vi.advanceTimersByTime(500);
    const drawn = during(2000);
    expect(drawn).toBeGreaterThan(40);
    // One frame in two of a fake clock ticking every 16 ms; 30 a second at 60 Hz.
    expect(drawn).toBeLessThanOrEqual(63);
    place.dispose();
  });

  it("draws every frame while it arrives", () => {
    const place = mount(onHome);
    expect(during(1000)).toBeGreaterThan(40);
    place.dispose();
  });

  it("draws nothing while the window is hidden", () => {
    const place = mount(idle);
    vi.advanceTimersByTime(300);
    show("hidden");
    expect(during(2000)).toBe(0);
    show("visible");
    expect(during(1000)).toBeGreaterThan(20);
    place.dispose();
  });

  it("draws once and then only on a change with reduced motion", () => {
    const onLive = vi.fn();
    const place = mount(onHome, { still: true, onLive });
    expect(onLive).toHaveBeenLastCalledWith(false);
    vi.advanceTimersByTime(600);
    expect(during(3000)).toBe(0);
    expect(during(0)).toBe(0);
    const before = gpu.draws;
    place.update({ ...onHome, order: "tasks", shrine: false, home: null });
    expect(gpu.draws).toBe(before + 1);
    place.dispose();
  });

  const inPane = () => {
    const page = document.createElement("main");
    document.body.append(page);
    host.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600);
    page.getBoundingClientRect = () => new DOMRect(100, 50, 600, 500);
    return mount(onHome, { page: () => page });
  };

  it("opens the window on the press of send, before the screen says it left", () => {
    const place = inPane();
    vi.advanceTimersByTime(600);
    expect(gpu.width).toBe(600);
    place.dive(true);
    vi.advanceTimersByTime(500);
    expect(gpu.width).toBe(800);
    // The screen catches up: the same dive goes on, and ends in the pane.
    place.update({ ...onHome, home: { ...home, leaving: true } });
    vi.advanceTimersByTime(100);
    expect(gpu.width).toBe(800);
    vi.advanceTimersByTime(2000);
    expect(gpu.width).toBe(600);
    place.dispose();
  });

  it("shuts the window when a dive is given up", () => {
    const place = inPane();
    place.dive(true);
    vi.advanceTimersByTime(500);
    place.dive(false);
    vi.advanceTimersByTime(400);
    expect(gpu.width).toBe(600);
    place.dispose();
  });

  it("is let go in the middle of a dive", () => {
    const onLive = vi.fn();
    const place = mount(onHome, { onLive });
    vi.advanceTimersByTime(500);
    place.dive(true);
    place.update({ ...onHome, home: { ...home, leaving: true } });
    vi.advanceTimersByTime(300);
    place.dispose();
    expect(host.querySelector("canvas")).toBeNull();
    expect(onLive).toHaveBeenLastCalledWith(false);
    expect(during(3000)).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("hides while the context is lost and comes back by itself", () => {
    const onLive = vi.fn();
    const place = mount(idle, { onLive });
    const canvas = host.querySelector<HTMLCanvasElement>('[data-slot="place-canvas"]')!;
    canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
    expect(canvas.style.visibility).toBe("hidden");
    // The element behind is the ground again.
    expect(host.hasAttribute("data-painted")).toBe(false);
    expect(onLive).toHaveBeenLastCalledWith(false);
    expect(during(1000)).toBe(0);
    canvas.dispatchEvent(new Event("webglcontextrestored"));
    expect(canvas.style.visibility).toBe("");
    expect(onLive).toHaveBeenLastCalledWith(true);
    expect(during(1000)).toBeGreaterThan(20);
    place.dispose();
  });

  it("tracks live scroll on the GPU without re-reading the DOM until scroll settles", () => {
    const scroller = document.createElement("div");
    document.body.append(scroller);
    const place = mount(idle, { read: () => scroller });
    const initialMasks = gpu.masks;
    scroller.scrollTop = 140;
    scroller.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(20);
    expect(gpu.scrollCalls).toBeGreaterThan(0);
    expect(gpu.scrollY).toBe(140);
    // Still scrolling: DOM mask must not thrash mid-scroll.
    expect(gpu.masks).toBe(initialMasks);
    vi.advanceTimersByTime(150);
    place.dispose();
  });
});
