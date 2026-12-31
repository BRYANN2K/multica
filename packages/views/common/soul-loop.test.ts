import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { animateSoul, MAX_MOVING, SOUL_RANK } from "./soul-loop";

let frames: FrameRequestCallback[] = [];

beforeEach(() => {
  frames = [];
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((frame) => frames.push(frame));
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {
    frames = [];
  });
});

afterEach(() => vi.restoreAllMocks());

describe("the movement budget", () => {
  it("moves the lights at work first and holds those past the budget once", () => {
    const passing = Array.from({ length: MAX_MOVING }, () => ({ step: vi.fn(() => true), hold: vi.fn() }));
    const working = { step: vi.fn(() => true), hold: vi.fn() };
    const leave = [
      ...passing.map(({ step, hold }) => animateSoul(step, { rank: SOUL_RANK.passing, hold })),
      animateSoul(working.step, { rank: SOUL_RANK.working, hold: working.hold }),
    ];
    for (let i = 0; i < 2; i++) frames.shift()?.(i * 16);

    const last = passing.at(-1)!;
    expect(working.step).toHaveBeenCalledTimes(2);
    expect(passing[0]!.step).toHaveBeenCalledTimes(2);
    expect(last.step).not.toHaveBeenCalled();
    expect(last.hold).toHaveBeenCalledTimes(1);
    for (const stop of leave) stop();
  });
});
