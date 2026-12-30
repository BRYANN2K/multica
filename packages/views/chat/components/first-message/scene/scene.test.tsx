import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppearanceStore } from "@multica/core/appearance";
import type { FirstSceneProps } from "../scene-props";
import { FirstScene } from "./index";

vi.mock("./load-place", () => ({ loadPlace: () => Promise.resolve(new Float32Array(80)) }));

/** A WebGL2 context that only counts what is made and what is freed. */
function fakeContext() {
  const made: object[] = [];
  const freed = new Set<object>();
  const lose = vi.fn();
  const draws = vi.fn();
  const gl = new Proxy({} as Record<string, unknown>, {
    get(target, name) {
      if (typeof name !== "string") return undefined;
      if (name in target) return target[name];
      if (/^[A-Z0-9_]+$/.test(name)) return 1;
      return (target[name] = (...args: unknown[]) => {
        if (name.startsWith("create")) {
          const resource = { name };
          made.push(resource);
          return resource;
        }
        if (name.startsWith("delete")) freed.add(args[0] as object);
        if (name === "drawArrays") draws();
        if (name === "getExtension") return args[0] === "WEBGL_lose_context" ? { loseContext: lose } : null;
        return name === "getProgramParameter" ? true : null;
      });
    },
  });
  return { gl, made, freed, lose, draws };
}

let context: ReturnType<typeof fakeContext>;
let webgl = true;
let intersect: (seen: boolean) => void;
let visibility: DocumentVisibilityState = "visible";

const show = (state: DocumentVisibilityState) => {
  visibility = state;
  document.dispatchEvent(new Event("visibilitychange"));
};
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

const props: FirstSceneProps = {
  soul: "Ada",
  effort: 0.5,
  picking: false,
  awake: false,
  beat: 0,
  boxTop: 400,
  title: { top: 320, bottom: 380 },
  leaving: false,
  onArrived: () => {},
};

async function open(over: Partial<FirstSceneProps> = {}) {
  const onArrived = vi.fn();
  const scene = render(<FirstScene {...props} onArrived={onArrived} {...over} />);
  await wait(100);
  const update = (next: Partial<FirstSceneProps>) =>
    scene.rerender(<FirstScene {...props} onArrived={onArrived} {...over} {...next} />);
  return { ...scene, update, onArrived };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "performance"] });
  context = fakeContext();
  webgl = true;
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((kind: string) =>
    kind === "webgl2" && webgl ? context.gl : null) as never);
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(report: (entries: { isIntersecting: boolean }[]) => void) {
        intersect = (seen) => report([{ isIntersecting: seen }]);
      }
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  useAppearanceStore.setState({ reduceMotion: false });
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("FirstScene", () => {
  it("is decoration only", async () => {
    const { container } = await open();
    const host = container.firstElementChild!;
    expect(host.getAttribute("aria-hidden")).toBe("true");
    expect(host.className).toContain("pointer-events-none");
  });

  it("says it arrived once, after the camera went through", async () => {
    const { update, onArrived } = await open();
    update({ leaving: true });
    await wait(1200);
    expect(onArrived).not.toHaveBeenCalled();
    await wait(100);
    update({ leaving: true, boxTop: 500 });
    await wait(3000);
    expect(onArrived).toHaveBeenCalledTimes(1);
  });

  it("says nothing when the departure is called off", async () => {
    const { update, onArrived } = await open();
    update({ leaving: true });
    await wait(400);
    update({ leaving: false });
    await wait(3000);
    expect(onArrived).not.toHaveBeenCalled();
  });

  it("says it at once without WebGL2", async () => {
    webgl = false;
    const { update, onArrived } = await open();
    update({ leaving: true });
    await wait(1);
    expect(onArrived).toHaveBeenCalledTimes(1);
  });

  it("says it at once with reduced motion", async () => {
    useAppearanceStore.setState({ reduceMotion: true });
    const { update, onArrived } = await open();
    update({ leaving: true });
    await wait(1);
    await wait(3000);
    expect(onArrived).toHaveBeenCalledTimes(1);
  });

  it("says it once when hidden before or during the departure", async () => {
    const during = await open();
    during.update({ leaving: true });
    await wait(300);
    show("hidden");
    await wait(2000);
    expect(during.onArrived).toHaveBeenCalledTimes(1);

    const before = await open();
    before.update({ leaving: true });
    await wait(1);
    expect(before.onArrived).toHaveBeenCalledTimes(1);
  });

  it("draws only while it can be seen", async () => {
    await open();
    const frames = async () => {
      const drawn = context.draws.mock.calls.length;
      await wait(500);
      return context.draws.mock.calls.length - drawn;
    };
    expect(await frames()).toBeGreaterThan(0);
    show("hidden");
    expect(await frames()).toBe(0);
    show("visible");
    expect(await frames()).toBeGreaterThan(0);
    act(() => intersect(false));
    expect(await frames()).toBe(0);
    act(() => intersect(true));
    expect(await frames()).toBeGreaterThan(0);
  });

  it("stops on a lost context and takes up again when it is back", async () => {
    const { container } = await open();
    const canvas = container.querySelector("canvas")!;
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
    });
    const drawn = context.draws.mock.calls.length;
    await wait(500);
    expect(context.draws.mock.calls.length).toBe(drawn);
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextrestored"));
    });
    await wait(500);
    expect(context.draws.mock.calls.length).toBeGreaterThan(drawn);
  });

  it("with reduced motion, draws only on a change", async () => {
    useAppearanceStore.setState({ reduceMotion: true });
    const { update } = await open();
    // One frame on paper: the place, the light, then the composed picture.
    const frame = 3;
    const drawn = context.draws.mock.calls.length;
    await wait(1000);
    update({});
    await wait(100);
    expect(context.draws.mock.calls.length).toBe(drawn);
    update({ soul: "Grace" });
    await wait(100);
    expect(context.draws.mock.calls.length).toBe(drawn + frame);
  });

  it("frees every GPU resource when it goes", async () => {
    const { unmount, container } = await open();
    expect(context.made.length).toBeGreaterThan(0);
    unmount();
    expect(context.made.filter((resource) => !context.freed.has(resource))).toEqual([]);
    expect(context.lose).toHaveBeenCalled();
    expect(container.querySelector("canvas")).toBeNull();
    const drawn = context.draws.mock.calls.length;
    await wait(500);
    expect(context.draws.mock.calls.length).toBe(drawn);
  });
});
