// @vitest-environment node
import { describe, expect, it } from "vitest";
import { layoutFactory, MIN_STEP_WIDTH, type Layout, type Rect } from "./layout";
import { buildModel, singleLetters, zoneColors } from "./model";
import { actorOf, fixtureWorkflow, statusOf, WORDS, type FixtureOptions } from "./fixtures";

const WIDTHS = [360, 520, 780, 980, 1176, 1400, 2200];

function lay(o: FixtureOptions, width: number, extra: { editing?: boolean; expanded?: Set<string>; plain?: boolean; railLabels?: boolean; bandBefore?: null; end?: null } = {}) {
  const model = buildModel(fixtureWorkflow(o), statusOf(), actorOf(), WORDS);
  return layoutFactory({
    width,
    steps: model.path.map((s) => ({ key: s.key, zoneKey: s.zoneKey })),
    zones: model.zones,
    edges: model.edges,
    bandBefore: model.bandBefore,
    end: model.done?.key,
    ...extra,
  });
}

const hit = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** Every segment of every line, against the inside of every step. */
function crossings(layout: Layout) {
  const out: string[] = [];
  for (const route of layout.routes) {
    for (let i = 0; i + 1 < route.points.length; i++) {
      const [ax, ay] = route.points[i]!;
      const [bx, by] = route.points[i + 1]!;
      if (ax !== bx && ay !== by) out.push(`${route.id} slants`);
      const segment = { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) };
      for (const node of layout.nodes) {
        const inside = { x: node.x + 1, y: node.y + 1, w: node.w - 2, h: node.h - 2 };
        if (hit({ ...segment, w: segment.w || 0.5, h: segment.h || 0.5 }, inside)) out.push(`${route.id} crosses ${node.id}`);
      }
    }
  }
  return out;
}

/** Two level lines drawn on top of each other. A shared start or end is one trunk. */
function stacked(layout: Layout) {
  const level = layout.routes.flatMap((r) =>
    r.points.slice(1).flatMap(([bx, by], i) => {
      const [ax, ay] = r.points[i]!;
      return ay === by && ax !== bx ? [{ id: r.id, from: r.from, to: r.to, y: ay, lo: Math.min(ax, bx), hi: Math.max(ax, bx) }] : [];
    }),
  );
  return level.flatMap((a, i) =>
    level.slice(i + 1).flatMap((b) => (a.y === b.y && a.to !== b.to && a.from !== b.from && a.lo < b.hi - 1 && b.lo < a.hi - 1 ? [`${a.id} on ${b.id}`] : [])),
  );
}

function checks(layout: Layout) {
  expect(crossings(layout)).toEqual([]);
  const nodes = layout.nodes;
  nodes.forEach((a, i) => nodes.slice(i + 1).forEach((b) => expect(hit(a, b), `${a.id}/${b.id}`).toBe(false)));
  const labels = layout.routes.flatMap((r) => (r.label ? [r.label] : []));
  labels.forEach((a, i) => {
    labels.slice(i + 1).forEach((b) => expect(hit(a, b), `${a.text}/${b.text}`).toBe(false));
    nodes.forEach((n) => expect(hit(a, n), `${a.text} on ${n.id}`).toBe(false));
  });
  for (const n of nodes) {
    expect(n.x).toBeGreaterThanOrEqual(0);
    expect(n.x + n.w).toBeLessThanOrEqual(layout.width);
    expect(n.y + n.h).toBeLessThanOrEqual(layout.height);
    if (layout.width >= 248) expect(n.w).toBeGreaterThanOrEqual(MIN_STEP_WIDTH);
  }
  for (const route of layout.routes) for (const [x] of route.points) expect(x >= 0 && x <= layout.width).toBe(true);
}

const CASES: Record<string, FixtureOptions> = {
  "no step": { steps: 0 },
  "one step": { steps: 1 },
  three: { steps: 3, back: [[2, 1]] },
  "twelve with zones": { steps: 12, zones: [4, 4], back: [[4, 1], [3, 1], [2, 1], [9, 6], [9, 1]], gate: [5] },
  "the owner's shape": { steps: 15, zones: [4, 4], lanes: 3, skip: { 7: ["l0"], 10: ["l0"] }, back: [[5, 4], [6, 4], [7, 4], [8, 7], [11, 4]] },
  "fifty": { steps: 50, zones: [1, 20, 5, 1, 8], lanes: 2, skip: { 3: ["l0"], 30: ["l1"] }, back: [[49, 1], [20, 10]] },
  "fifty without zones": { steps: 50, back: [[49, 1], [30, 29], [12, 2]] },
  "zones of one": { steps: 20, zones: Array.from({ length: 19 }, () => 1), back: [[19, 1]] },
  "zone of twenty": { steps: 24, zones: [20], back: [[20, 1], [15, 14]] },
  "two lanes skipping the same": { steps: 9, lanes: 2, skip: { 3: ["l0", "l1"], 4: ["l0", "l1"] }, back: [[8, 1]] },
  "return from the last to the first": { steps: 14, back: [[13, 0]] },
};

describe("layout", () => {
  for (const [name, options] of Object.entries(CASES)) {
    it(`holds with ${name} at every width`, () => {
      for (const width of WIDTHS) {
        checks(lay(options, width));
        checks(lay(options, width, { editing: true }));
      }
    });
  }

  it("never draws two different lines on top of each other", () => {
    for (const options of Object.values(CASES)) for (const width of [780, 1176]) expect(stacked(lay(options, width))).toEqual([]);
  });

  it("reads like the design at 1176px: four per row, 241 wide", () => {
    const layout = lay(CASES["the owner's shape"]!, 1176);
    expect(layout.columns).toBe(4);
    expect(layout.nodes.find((n) => n.kind === "step")!.w).toBe(241);
    expect(layout.density).toBe("full");
  });

  it("goes compact above 16 steps and folds zones above 30", () => {
    expect(lay({ steps: 17 }, 1176).density).toBe("compact");
    const folded = lay(CASES.fifty!, 1176);
    expect(folded.density).toBe("folded");
    const fold = folded.nodes.find((n) => n.kind === "fold")!;
    expect(fold.stepKeys.length).toBeGreaterThan(0);
    const open = lay(CASES.fifty!, 1176, { expanded: new Set([fold.id]) });
    expect(open.nodes.some((n) => n.id === fold.id)).toBe(false);
    expect(open.zones.find((z) => z.id === fold.id)?.foldable).toBe(true);
    checks(open);
  });

  it("keeps a wrap inside its zone", () => {
    const layout = lay({ steps: 11, zones: [9] }, 1176);
    const box = layout.zones[0]!;
    const inZone = new Set(layout.nodes.filter((n) => n.zoneKey === "z0").map((n) => n.id));
    const wraps = layout.routes.filter((r) => inZone.has(r.from) && inZone.has(r.to));
    expect(wraps.length).toBe(8);
    for (const route of wraps) for (const [x, y] of route.points) {
      expect(x).toBeGreaterThanOrEqual(box.x);
      expect(x).toBeLessThanOrEqual(box.x + box.w);
      expect(y).toBeGreaterThanOrEqual(box.y);
      expect(y).toBeLessThanOrEqual(box.y + box.h);
    }
  });

  it("keeps zone titles clear of the lines through their header", () => {
    for (const width of WIDTHS) {
      const layout = lay(CASES["the owner's shape"]!, width);
      for (const zone of layout.zones) {
        for (const route of layout.routes) {
          route.points.slice(1).forEach(([bx, by], i) => {
            const [ax, ay] = route.points[i]!;
            if (ax !== bx) return;
            expect(hit({ x: ax, y: Math.min(ay, by), w: 0.5, h: Math.abs(by - ay) || 0.5 }, zone.title), `${route.id} through ${zone.id}`).toBe(false);
          });
        }
      }
    }
  });

  it("centers partial rows horizontally inside the map", () => {
    const layout = lay({ steps: 2, zones: [2] }, 1200);
    const steps = layout.nodes.filter((n) => n.kind === "step");
    expect(steps).toHaveLength(2);
    const left = steps[0]!.x;
    const right = layout.width - (steps[1]!.x + steps[1]!.w);
    expect(Math.abs(left - right)).toBeLessThanOrEqual(2);
    const zone = layout.zones[0]!;
    const zLeft = zone.x;
    const zRight = layout.width - (zone.x + zone.w);
    expect(Math.abs(zLeft - zRight)).toBeLessThanOrEqual(2);
  });

  it("gives every zone its own row when railLabels is enabled so vertical rails never overlap", () => {
    const layout = layoutFactory({
      width: 1440,
      steps: [
        { key: "s1", zoneKey: "z1" },
        { key: "s2", zoneKey: "z1" },
        { key: "s3", zoneKey: "z2" },
        { key: "s4", zoneKey: "z2" },
        { key: "s5", zoneKey: "z3" },
        { key: "s6", zoneKey: "z3" },
        { key: "s7", zoneKey: "z3" },
        { key: "s8", zoneKey: "z4" },
      ],
      zones: [
        { key: "z1", name: "Phase 1" },
        { key: "z2", name: "Phase 2" },
        { key: "z3", name: "Phase 3" },
        { key: "z4", name: "Phase 4" },
      ],
      edges: [
        { from: "s1", to: "s2", kind: "next" },
        { from: "s2", to: "s3", kind: "next" },
        { from: "s3", to: "s4", kind: "next" },
        { from: "s4", to: "s5", kind: "next" },
        { from: "s5", to: "s6", kind: "next" },
        { from: "s6", to: "s7", kind: "next" },
        { from: "s7", to: "s8", kind: "next" },
      ],
      bandBefore: null,
      railLabels: true,
    });
    expect(layout.zones).toHaveLength(4);
    for (let i = 1; i < layout.zones.length; i++) {
      const prev = layout.zones[i - 1]!;
      const curr = layout.zones[i]!;
      expect(curr.y).toBeGreaterThanOrEqual(prev.y + prev.h - 4);
    }
    checks(layout);
  });
});

describe("the plain map", () => {
  const plain = { plain: true, railLabels: true, bandBefore: null, end: null };
  const shapes: FixtureOptions[] = [
    { steps: 7, zones: [2, 2], lanes: 3, skip: { 2: ["l0"] } },
    { steps: 14, zones: [1, 1, 5, 2], back: [[9, 2], [5, 3]], gate: [4] },
    { steps: 24, zones: [3, 6, 4, 2], lanes: 4, back: [[20, 1]] },
  ];

  it.each(WIDTHS)("keeps every card its size on evenly spaced rows at %i", (width) => {
    for (const shape of shapes) {
      const layout = lay(shape, width, plain);
      expect(crossings(layout)).toEqual([]);
      for (const node of layout.nodes) {
        expect(node.w).toBeLessThanOrEqual(194);
        expect(node.x).toBeGreaterThanOrEqual(0);
        expect(node.x + node.w).toBeLessThanOrEqual(layout.width);
      }
      expect([...new Set(layout.nodes.map((n) => n.y))]).toEqual(layout.nodes.flatMap((n, i, all) => (i && all[i - 1]!.row === n.row ? [] : [n.row * 124])));
      expect(layout.routes.every((r) => !r.label)).toBe(true);
    }
  });

  it("runs the road through the middle of the space between two rows", () => {
    const layout = lay({ steps: 7, zones: [2, 2] }, 1052, plain);
    const rows = new Map(layout.nodes.map((n) => [n.id, n]));
    for (const route of layout.routes.filter((r) => r.kind === "next" && rows.get(r.to)!.row === rows.get(r.from)!.row + 1)) {
      for (const [, y] of route.points.slice(1, -1)) expect(y).toBe(rows.get(route.to)!.y - 20);
    }
  });

  it("gives each lane a letter of its own name, and each zone the color of its first own status", () => {
    const named = (...names: string[]) => Object.values(singleLetters(names.map((name) => ({ key: name, name }))));
    expect(named("Express", "Entretien", "Élan", "Elan", "東京", "東")).toEqual(["E", "N", "É", "L", "東", "6"]);
    const path = [{ key: "todo", zoneKey: "a" }, { key: "x", zoneKey: "a" }, { key: "y", zoneKey: "a" }, { key: "todo2", zoneKey: "b" }, { key: "z" }];
    expect(zoneColors({ path: path as never }, (s) => (s.key.startsWith("todo") ? undefined : `color-${s.key}`))).toEqual({ a: "color-x" });
  });
});
