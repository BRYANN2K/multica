import { describe, expect, it } from "vitest";
import { CONSTRUCT_POINTS, constructShape, lineOf } from "./construct-shape";

const NAMES = ["gpt-6", "gpt-6-mini", "gpt-6-codex", "claude-opus-5-6", "claude-sonnet-5-6", "kimi-k3", "glm-6", "deepseek-v5", "x", ""];

describe("constructShape", () => {
  it("draws the same body for a name each time, and never the same for two names", () => {
    const bodies = NAMES.map((name) => constructShape(name).points);
    expect(constructShape("gpt-6").points).toEqual(bodies[0]);
    expect(new Set(bodies.map((points) => points.slice(0, 300).join())).size).toBe(NAMES.length);
  });

  it("keeps every point inside its room, in order along the axis", () => {
    for (const name of NAMES) {
      const { points, links } = constructShape(name);
      expect(points).toHaveLength(CONSTRUCT_POINTS * 3);
      for (let i = 0; i < CONSTRUCT_POINTS; i++) {
        expect(Math.abs(points[i * 3]!)).toBeLessThanOrEqual(1);
        expect(Math.hypot(points[i * 3 + 1]!, points[i * 3 + 2]!)).toBeLessThanOrEqual(1);
        if (i > 0) expect(points[i * 3]!).toBeGreaterThan(points[i * 3 - 3]!);
      }
      expect(Math.max(...links)).toBeLessThan(CONSTRUCT_POINTS);
    }
  });

  it("gives the versions of one model the same line", () => {
    expect(lineOf("claude-opus-5-6")).toBe(lineOf("Claude_Opus_4.1"));
    expect(lineOf("gpt-6-mini")).not.toBe(lineOf("gpt-6"));
  });
});
