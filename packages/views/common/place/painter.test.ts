import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPainter, type FromPainter } from "./painter";

vi.mock("./renderer", () => ({
  Renderer: class {
    setBody() {}
    setMask() {}
    draw() {}
    dispose() {}
  },
}));

const light = { letters: "Ada", seed: 0, weave: null, hue: 210 };
const home = { light, effort: 0.6, picking: false, awake: false, beat: 0, boxTop: 400, leaving: false };

let frame: FrameRequestCallback | null = null;
let now = 0;

/** Runs `count` frames that come `apart` milliseconds after one another. */
const run = (count: number, apart: number) => {
  for (let i = 0; i < count; i++) {
    now += apart;
    const next = frame!;
    frame = null;
    next(now);
  }
};

const dive = () => {
  const posted: FromPainter["type"][] = [];
  const canvas = () =>
    Object.assign(document.createElement("canvas"), {
      getContext: (kind: string) => (kind === "webgl2" ? { getExtension: () => null } : null),
    });
  const painter = createPainter({ ground: canvas(), points: canvas(), glow: canvas() }, false, (out) => posted.push(out.type))!;
  painter.send({ type: "size", width: 800, height: 600, ratio: 1 });
  painter.send({ type: "input", input: { order: "home", shrine: true, home, strength: 0.6, speed: 1, paper: false } });
  run(3, 33);
  painter.send({ type: "dive" });
  return { painter, posted };
};

beforeEach(() => {
  now = 0;
  vi.stubGlobal("requestAnimationFrame", (next: FrameRequestCallback) => ((frame = next), 1));
  vi.stubGlobal("cancelAnimationFrame", () => (frame = null));
});

afterEach(() => vi.unstubAllGlobals());

describe("the painter judging a dive", () => {
  it("gives up one whose frames come too far apart", () => {
    const { painter, posted } = dive();
    run(8, 60);
    expect(posted).toContain("slow");
    painter.dispose();
  });

  it("keeps one that runs at sixty frames a second, a late frame included", () => {
    const { painter, posted } = dive();
    run(8, 16);
    run(1, 120);
    run(20, 16);
    expect(posted).not.toContain("slow");
    painter.dispose();
  });
});
