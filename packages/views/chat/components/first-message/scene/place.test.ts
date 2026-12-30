// @vitest-environment node
import { describe, expect, it } from "vitest";
import { KIND, STRIDE } from "./dimensions";
import { PointCloud } from "./points";
import { createRandom } from "./random";
import { shrine } from "./shrine";

// The hall is half a million turns of noise: too slow for the test VM. The
// shrine and the list of points are what can be got wrong cheaply.
function build() {
  const random = createRandom(7);
  const cloud = new PointCloud(random);
  const steps = shrine(cloud, random);
  let pauses = 0;
  while (!steps.next().done) pauses++;
  return { points: cloud.take(), pauses };
}

describe("the place", () => {
  it("is the same every time, and built step by step", () => {
    const first = build();
    expect(first.pauses).toBeGreaterThan(4);
    expect(build().points).toEqual(first.points);
    for (let at = 6; at < first.points.length; at += STRIDE) expect(first.points[at]).toBe(KIND.shrine);
  });

  it("keeps every point as the list grows", () => {
    const cloud = new PointCloud(() => 0.5);
    for (let i = 0; i < 70_000; i++) cloud.put(i, 0, 0, 1, 1, 1, KIND.hall);
    const points = cloud.take();
    expect(points).toHaveLength(70_000 * STRIDE);
    expect(points[69_999 * STRIDE]).toBe(69_999);
    expect(points[7]).toBe(0.5);
  });
});
