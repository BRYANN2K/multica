import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlaceHome } from "@multica/core/window";
import { mountPlace, type PlaceInput, type PlaceOptions } from "./engine";

const gpu = vi.hoisted(() => ({ draws: 0 }));
vi.mock("./renderer", () => ({
  Renderer: class {
    setBody() {}
    setMask() {}
    draw() {
      gpu.draws++;
    }
    dispose() {}
  },
}));

const idle: PlaceInput = { order: "chat", shrine: false, home: null, strength: 0.6, speed: 1 };
const home: PlaceHome = { soul: "Ada", effort: 0.6, picking: false, awake: false, beat: 0, boxTop: 400, leaving: false };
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

  it("is let go in the middle of a dive", () => {
    const page = document.createElement("main");
    document.body.append(page);
    const onLive = vi.fn();
    const place = mount(onHome, { page: () => page, onLive });
    vi.advanceTimersByTime(500);
    place.update({ ...onHome, home: { ...home, leaving: true } });
    vi.advanceTimersByTime(300);
    expect(host.style.clipPath).not.toBe("");
    place.dispose();
    expect(host.style.clipPath).toBe("");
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
    expect(onLive).toHaveBeenLastCalledWith(false);
    expect(during(1000)).toBe(0);
    canvas.dispatchEvent(new Event("webglcontextrestored"));
    expect(canvas.style.visibility).toBe("");
    expect(onLive).toHaveBeenLastCalledWith(true);
    expect(during(1000)).toBeGreaterThan(20);
    place.dispose();
  });
});
