// @vitest-environment node
import { describe, expect, it } from "vitest";
import { DOOR, GROUND, hallPoints } from "./hall";

const points = hallPoints();
const each = (visit: (x: number, y: number, z: number, kind: number) => void) => {
  for (let i = 0; i < points.length; i += 4) visit(points[i]!, points[i + 1]!, points[i + 2]!, Math.floor(points[i + 3]!));
};

describe("the hall", () => {
  it("is the same place every time", () => {
    const again = hallPoints();
    expect(again.length === points.length && again.every((value, i) => value === points[i])).toBe(true);
  });

  it("leaves the opening of the door free", () => {
    let inside = 0;
    each((x, y, z, kind) => {
      if (kind === 4 && z <= DOOR.z + 0.1 && Math.abs(x) < DOOR.half - 0.01 && y > GROUND + 0.01 && y < DOOR.top - 0.01) inside++;
    });
    expect(inside).toBe(0);
  });

  it("keeps the chamber behind the door", () => {
    each((_, __, z, kind) => {
      if (kind === 7) expect(z).toBeLessThanOrEqual(DOOR.z);
    });
  });
});
