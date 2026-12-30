// @vitest-environment node
import { describe, expect, it } from "vitest";
import { Simulation, type SceneInput } from "./simulation";

const input: SceneInput = {
  soul: "Ada",
  effort: 1,
  picking: false,
  awake: false,
  beat: 0,
  boxTop: 400,
  title: null,
  leaving: false,
};

function start(over: Partial<SceneInput> = {}, still = false) {
  const scene = new Simulation({ ...input, ...over }, still);
  scene.resize(1200, 700);
  scene.step(0, true);
  return scene;
}

const run = (scene: Simulation, seconds: number) => {
  for (let i = 0; i < seconds * 60; i++) scene.step(1 / 60, true);
};

/** The lowest point of the light's body on screen. */
function foot(scene: Simulation) {
  const { core } = scene.frame();
  // The halo's radius is 1.55 times the body's, which reaches 1.25 times that.
  return core.y + (core.radius / 1.55) * 1.25;
}

describe("Simulation", () => {
  it.each([600, 400, 250, 150, 90])("keeps the light above a box at %i px", (boxTop) => {
    for (const picking of [false, true]) {
      const scene = start({ boxTop, picking });
      run(scene, 2);
      expect(foot(scene)).toBeLessThanOrEqual(boxTop);
    }
  });

  it("changes state from where it is, without a jump", () => {
    const scene = start();
    run(scene, 3);
    let before = scene.frame();
    const changes: Partial<SceneInput>[] = [
      { picking: true },
      { picking: false, boxTop: 200 },
      { boxTop: 400, leaving: true },
      { leaving: false, soul: "Grace", effort: 0 },
    ];
    for (const change of changes) {
      scene.update({ ...input, ...change });
      // Interrupted a few frames in by the next one.
      for (let i = 0; i < 8; i++) {
        scene.step(1 / 60, true);
        const after = scene.frame();
        expect(Math.abs(after.camera[2] - before.camera[2])).toBeLessThan(0.7);
        expect(Math.abs(after.core.y - before.core.y)).toBeLessThan(40);
        expect(Math.abs(after.radius - before.radius)).toBeLessThan(0.2);
        before = after;
      }
    }
  });

  it("reshapes the light from where it stands when it changes its mind", () => {
    const scene = start();
    scene.update({ ...input, soul: "Grace" });
    run(scene, 0.3);
    const halfway = scene.soul.slice();
    scene.update({ ...input, soul: "Linus" });
    scene.step(1 / 60, true);
    const moved = Math.max(...halfway.map((value, i) => Math.abs(value - scene.soul[i]!)));
    expect(moved).toBeLessThan(0.35);
  });

  it("is done once the camera is through and the flash gone", () => {
    const scene = start();
    scene.update({ ...input, leaving: true });
    run(scene, 1);
    expect(scene.done).toBe(false);
    run(scene, 1);
    expect(scene.done).toBe(true);
  });

  it("waits for the place before it sweeps in", () => {
    const scene = new Simulation(input, false);
    scene.resize(1200, 700);
    for (let i = 0; i < 120; i++) scene.step(1 / 60, false);
    expect(scene.frame().boot).toBe(0);
  });

  it("still, stands at the end at once and never moves", () => {
    const scene = start({ picking: true }, true);
    const first = scene.frame();
    expect(first.dim).toBe(1);
    expect(first.boot).toBe(99);
    scene.update({ ...input, picking: true, beat: 1 });
    run(scene, 2);
    expect(scene.frame()).toEqual(first);
  });

  it("reports no change for the same screen", () => {
    const scene = start();
    expect(scene.update({ ...input, title: null })).toBe(false);
    expect(scene.update({ ...input, awake: true })).toBe(true);
  });

  it("stands the door and the light in the middle of the room left to them", () => {
    const scene = start({ room: { left: 200, right: 800 } });
    expect(scene.frame().centre).toBe(500);
    expect(scene.frame().core.x).toBeCloseTo(500, 0);
    expect(start().frame().centre).toBe(600);
  });

  it("eases to a new room from where it is", () => {
    const scene = start({ room: { left: 0, right: 800 } });
    expect(scene.update({ ...input, room: { left: 400, right: 1200 } })).toBe(true);
    scene.step(1 / 60, true);
    const { centre } = scene.frame();
    expect(centre).toBeGreaterThan(400);
    expect(centre).toBeLessThan(460);
    run(scene, 3);
    expect(scene.frame().centre).toBeCloseTo(800, 0);
  });

  it("sets the door lower in a scene that fills the window", () => {
    expect(start({ whole: true }).frame().horizon).toBeGreaterThan(start().frame().horizon);
  });
});
