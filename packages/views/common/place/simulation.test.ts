// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { PlaceHome } from "@multica/core/window";
import { DIVE_MS, openness, OPEN_MS, Simulation, THROUGH, type SimInput } from "./simulation";

const home: PlaceHome = {
  light: { letters: "Ada", seed: 0, weave: null, hue: 210 },
  effort: 0.6,
  picking: false,
  awake: false,
  beat: 0,
  boxTop: 480,
  leaving: false,
};

const input = (over: Partial<SimInput> = {}): SimInput => ({
  order: "home",
  shrine: true,
  home,
  strength: 0.6,
  speed: 1,
  paper: false,
  ...over,
});

const make = (over: Partial<SimInput> = {}, still = false) => {
  const simulation = new Simulation(still);
  simulation.resize(1400, 900, { x: 0, y: 0, width: 1400, height: 900 });
  simulation.update(input(over));
  return simulation;
};

const run = (simulation: Simulation, seconds: number) => {
  for (let t = 0; t < seconds; t += 0.05) simulation.step(0.05);
};

/** How far the floor's centre stands from the left edge. */
const centre = (simulation: Simulation) => (simulation.frame().uniforms.C as number[])[0]!;

describe("phases", () => {
  it("arrives on the home, then rests", () => {
    const simulation = make();
    expect(simulation.fast).toBe(true);
    run(simulation, 6);
    expect(simulation.fast).toBe(false);
    const frame = simulation.frame();
    expect(frame.shrine).toBe(true);
    expect(frame.orb?.alpha).toBeGreaterThan(0.9);
    expect(simulation.open).toBe(0);
  });

  it("opens the window, crosses, lands on the answer and closes on the discussion", () => {
    const simulation = make();
    run(simulation, 6);
    simulation.update(input({ home: { ...home, leaving: true } }));
    expect(simulation.diving).toBe(true);
    expect(simulation.currentOrder).toBe("home");

    simulation.step(0.5);
    expect(simulation.open).toBe(1);
    expect(simulation.wantsLanding).toBe(false);

    simulation.step((DIVE_MS * THROUGH) / 1000 - 0.5 + 0.01);
    expect(simulation.wantsLanding).toBe(true);
    expect(simulation.currentOrder).toBe("chat");
    simulation.landing({ x: 320, y: 610, r: 12 });
    simulation.step((DIVE_MS * (1 - THROUGH) * 0.75) / 1000);
    const orb = simulation.frame().orb!;
    expect(Math.abs(orb.x - 320)).toBeLessThan(10);
    expect(Math.abs(orb.y - 610)).toBeLessThan(10);

    simulation.step(OPEN_MS / 1000);
    expect(simulation.diving).toBe(false);
    expect(simulation.open).toBe(0);
    expect(simulation.currentOrder).toBe("chat");
    expect(simulation.frame().orb).toBeNull();
  });

  it("opens and shuts the window", () => {
    expect(openness(0)).toBe(0);
    expect(openness(OPEN_MS / 2)).toBe(1);
    expect(openness(OPEN_MS)).toBe(0);
    expect(openness(OPEN_MS * 0.9)).toBeGreaterThan(0);
    expect(openness(OPEN_MS * 0.9)).toBeLessThan(1);
  });

  it("comes back when the send is refused", () => {
    const simulation = make();
    run(simulation, 6);
    simulation.update(input({ home: { ...home, leaving: true } }));
    simulation.step(0.6);
    simulation.update(input());
    expect(simulation.diving).toBe(false);
    expect(simulation.open).toBe(0);
    expect(simulation.currentOrder).toBe("home");
  });

  it("finishes a dive whose screen unmounted", () => {
    const simulation = make();
    run(simulation, 6);
    simulation.update(input({ home: { ...home, leaving: true } }));
    simulation.step(0.3);
    simulation.update(input({ order: "tasks", shrine: false, home: null }));
    expect(simulation.diving).toBe(true);
    expect(simulation.currentOrder).toBe("home");
    run(simulation, OPEN_MS / 1000);
    expect(simulation.diving).toBe(false);
    expect(simulation.currentOrder).toBe("tasks");
    expect(simulation.frame().shrine).toBe(false);
  });
});

describe("ahead of the screen", () => {
  it("dives on the press of send and keeps going when the screen follows", () => {
    const simulation = make();
    run(simulation, 6);
    simulation.takeOff();
    expect(simulation.diving).toBe(true);
    simulation.step(0.2);
    // The screen has not said it is leaving yet: this is not a refusal.
    simulation.update(input({ home: { ...home, awake: true } }));
    expect(simulation.diving).toBe(true);
    simulation.update(input({ home: { ...home, leaving: true } }));
    simulation.step(0.2);
    expect(simulation.open).toBeGreaterThan(0.5);
    // Once it has, taking it back is a refusal.
    simulation.update(input());
    expect(simulation.diving).toBe(false);
  });

  it("gives a dive up from where it is", () => {
    const simulation = make();
    run(simulation, 6);
    simulation.takeOff();
    simulation.step(0.2);
    const open = simulation.open;
    simulation.skip();
    expect(simulation.diving).toBe(false);
    expect(simulation.open).toBe(open);
    simulation.step(0.1);
    expect(simulation.open).toBeLessThan(open);
    run(simulation, 1);
    expect(simulation.open).toBe(0);
    expect(simulation.currentOrder).toBe("chat");
  });

  it("only fades where the last crossing was too slow", () => {
    const simulation = make();
    run(simulation, 6);
    simulation.update(input({ home: { ...home, leaving: true, quick: true } }));
    expect(simulation.diving).toBe(false);
    expect(simulation.open).toBe(0);
    expect(simulation.currentOrder).toBe("chat");
  });
});

describe("the light", () => {
  it("changes its body for another light, not for the same one", () => {
    const simulation = make();
    run(simulation, 6);
    simulation.update(input({ home: { ...home, light: { ...home.light, hue: 20 } } }));
    expect(simulation.body.morphing).toBe(false);
    simulation.update(input({ home: { ...home, light: { ...home.light, seed: 4 } } }));
    expect(simulation.body.morphing).toBe(true);
  });
});

describe("orders", () => {
  it("moves from one mode to the next, from where it is", () => {
    const simulation = make({ order: "chat", shrine: false, home: null });
    simulation.step(0.016);
    const chat = centre(simulation);
    simulation.update(input({ order: "tasks", shrine: false, home: null }));
    simulation.step(0.05);
    const halfway = centre(simulation);
    expect(halfway).toBeLessThan(chat);
    run(simulation, 4);
    expect(centre(simulation)).toBeLessThan(halfway);
    expect(centre(simulation)).toBeCloseTo(700, 0);
    expect(simulation.frame().shrine).toBe(false);
  });

  it("keeps the shrine on the home", () => {
    const simulation = make({ order: "chat", shrine: false, home: null });
    run(simulation, 1);
    expect(simulation.frame().shrine).toBe(false);
  });

  it("sends one wave per event, not two at once, and turns red on a failure", () => {
    const simulation = make({ order: "chat", shrine: false, home: null });
    run(simulation, 1);
    simulation.beat({ kind: "step", lane: 3 });
    simulation.beat({ kind: "step", lane: 4 });
    const waves = () => simulation.frame().beats.filter((_, i) => i % 4 === 2 && _ > 0).length;
    expect(waves()).toBe(1);
    simulation.beat({ kind: "fail" });
    expect(simulation.frame().uniforms.E).toBe(1);
    run(simulation, 1);
    expect(simulation.frame().uniforms.E).toBe(0);
  });
});

describe("reduced motion", () => {
  it("holds a still picture", () => {
    const simulation = make({}, true);
    simulation.step(0);
    expect(simulation.fast).toBe(false);
    const before = simulation.frame();
    simulation.beat({ kind: "step", lane: 3 });
    simulation.step(1);
    const after = simulation.frame();
    expect(after.uniforms).toEqual(before.uniforms);
    expect(after.beats).toEqual(before.beats);
    expect(after.shrine).toBe(true);
  });

  it("changes screens without crossing anything", () => {
    const simulation = make({}, true);
    simulation.update(input({ home: { ...home, leaving: true } }));
    simulation.step(0);
    expect(simulation.diving).toBe(false);
    expect(simulation.open).toBe(0);
    expect(simulation.currentOrder).toBe("chat");
  });
});
