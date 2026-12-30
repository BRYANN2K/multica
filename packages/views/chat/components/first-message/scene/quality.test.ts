// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createGovernor, QUALITY_LEVELS } from "./quality";

const feed = (governor: ReturnType<typeof createGovernor>, gpu: number | null, interval = 16.7) => {
  let dropped = 0;
  for (let i = 0; i < 1000; i++) dropped += Number(governor.sample({ interval, cpu: 0.3, gpu }));
  return dropped;
};

describe("the quality governor", () => {
  it("keeps the finest picture while frames stay under budget", () => {
    const governor = createGovernor();
    expect(feed(governor, 9)).toBe(0);
    expect(governor.level).toBe(0);
  });

  it("gives up quality step by step under heavy frames, down to the last", () => {
    const governor = createGovernor();
    expect(feed(governor, 20)).toBe(QUALITY_LEVELS.length - 1);
    expect(governor.level).toBe(QUALITY_LEVELS.length - 1);
  });

  it("judges the GPU on the frames its clock answered for", () => {
    const governor = createGovernor();
    let dropped = 0;
    for (let i = 0; i < 1000; i++) {
      dropped += Number(governor.sample({ interval: 16.7, cpu: 0.3, gpu: i % 3 ? null : 20 }));
    }
    expect(dropped).toBeGreaterThan(0);
  });

  it("goes by missed frames when the GPU cannot be timed", () => {
    expect(feed(createGovernor(), null, 16.7)).toBe(0);
    expect(feed(createGovernor(), null, 33)).toBeGreaterThan(0);
  });
});
