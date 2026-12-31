import { afterEach, describe, expect, it, vi } from "vitest";
import { buildMask, CELL, readBoxes } from "./mask";

const at = (mask: ReturnType<typeof buildMask>, x: number, y: number) =>
  mask.data[Math.floor(y / CELL) * mask.width + Math.floor(x / CELL)];

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("buildMask", () => {
  it("steps back from what is read and is free well away from it", () => {
    const mask = buildMask([{ left: 0, top: 0, right: 140, bottom: 70 }], 700, 420);
    expect(at(mask, 20, 20)).toBe(0);
    expect(at(mask, 160, 20)).toBeGreaterThan(0);
    expect(at(mask, 160, 20)).toBeLessThan(255);
    expect(at(mask, 600, 300)).toBe(255);
  });

  it("is free everywhere when nothing is read", () => {
    expect(new Set(buildMask([], 140, 140).data)).toEqual(new Set([255]));
  });

  it("changes its key only with its boxes", () => {
    const box = { left: 0, top: 0, right: 140, bottom: 70 };
    expect(buildMask([box], 700, 420).key).toBe(buildMask([{ ...box }], 700, 420).key);
    expect(buildMask([box], 700, 420).key).not.toBe(buildMask([{ ...box, right: 300 }], 700, 420).key);
  });
});

describe("readBoxes", () => {
  const rects: Record<string, [number, number, number, number]> = {
    page: [0, 0, 800, 600],
    card: [20, 20, 200, 100],
    picture: [300, 20, 100, 100],
    behind: [20, 300, 100, 40],
    passed: [300, 300, 100, 40],
    away: [2000, 20, 100, 100],
  };

  it("takes cards and pictures, walks past the ground, and leaves out what cannot be read", () => {
    document.body.innerHTML = `
      <div id="page" style="background-color: rgb(1, 2, 3)">
        <div id="card" style="background-color: rgb(9, 9, 9)"></div>
        <img id="picture" />
        <div inert><div id="behind" style="background-color: rgb(9, 9, 9)"></div></div>
        <div data-through><div id="passed" style="background-color: rgb(9, 9, 9)"></div></div>
        <div id="away" style="background-color: rgb(9, 9, 9)"></div>
      </div>`;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return new DOMRect(...(rects[this.id] ?? [0, 0, 0, 0]));
    });
    const boxes = readBoxes(document.body, { left: 0, top: 0, right: 800, bottom: 600 });
    expect(boxes).toEqual([
      { left: 20, top: 20, right: 220, bottom: 120 },
      { left: 300, top: 20, right: 400, bottom: 120 },
    ]);
  });
});
