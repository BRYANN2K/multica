import { describe, expect, it } from "vitest";
import { SOUL_POINTS, soulNameOf, soulShape } from "./soul-shape";

const distance = (a: Float32Array, b: Float32Array) =>
  Math.sqrt(a.reduce((sum, value, i) => sum + (value - b[i]!) ** 2, 0) / SOUL_POINTS);

describe("soulShape", () => {
  it("gives the same body for the same name", () => {
    const first = soulShape("Ada");
    for (let i = 0; i < 80; i++) soulShape(`Other ${i}`);
    expect(soulShape("Ada")).toEqual(first);
  });

  it("gives different bodies to names with the same letters in another order", () => {
    expect(distance(soulShape("Nora"), soulShape("Aron"))).toBeGreaterThan(0.2);
  });

  it.each(["", "🙂", "Élodie", "山田", "A very long name for one agent"])("stays finite and in its box for %j", (name) => {
    const points = soulShape(name);
    expect(points).toHaveLength(SOUL_POINTS * 3);
    expect(points.every((value) => Number.isFinite(value) && Math.abs(value) < 1.6)).toBe(true);
  });
});

describe("soulNameOf", () => {
  const runtimes = [{ id: "r1", name: "Laptop" }, { id: "r2", name: "Server" }];
  const one = { id: "a", name: "Builder", runtime_id: "r1" };
  const two = { id: "b", name: "builder ", runtime_id: "r2" };

  it("is the agent's name when no other agent has it", () => {
    expect(soulNameOf(one, [one], runtimes)).toBe("Builder");
  });

  it("adds where the agent runs when two agents share a name", () => {
    expect(soulNameOf(one, [one, two], runtimes)).toBe("Builder Laptop");
    expect(soulNameOf(two, [one, two], runtimes)).toBe("builder  Server");
  });
});
