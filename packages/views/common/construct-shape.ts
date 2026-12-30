// The body of a model: points along one axis, drawn from its name alone. Two
// models never look the same, and two versions of one model look related.

export const CONSTRUCT_POINTS = 900;
const GOLDEN = 0.6180339887498949;
const TAU = Math.PI * 2;

export interface ConstructShape {
  /** x, y, z of each point. x runs from -1 to 1, y and z stay within 1. */
  points: Float32Array;
  /** Pairs of points close enough to be joined. */
  links: Uint16Array;
}

export function hashOf(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return hash >>> 0;
}

function randomFrom(seed: number): () => number {
  let state = seed || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** What versions of one model share: its name without the numbers. */
export const lineOf = (id: string): string =>
  id
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean)
    .join("-");

/** Radius and angle at `u` along the axis (0 to 1) for the point that sits at `v` around it. */
type Body = (u: number, v: number, i: number) => [radius: number, angle: number];

const wave = (x: number) => 0.5 + 0.5 * Math.sin(x * TAU);

/** Each body is a family. The numbers inside come from the full name. */
const BODIES: ((pick: (min: number, max: number) => number) => Body)[] = [
  // Strands wound around each other, joined by rungs.
  (pick) => {
    const strands = Math.round(pick(2, 4));
    const turns = pick(1.1, 2.3);
    return (u, v, i) => {
      const rung = i % 5 === 0;
      const strand = Math.floor(v * strands) / strands;
      const spread = (v * strands) % 1;
      return rung
        ? [0.86 * Math.abs(spread * 2 - 1), (strand + turns * (Math.round(u * 26) / 26)) * TAU + (spread > 0.5 ? Math.PI : 0)]
        : [0.86 + 0.1 * (spread - 0.5), (strand + turns * u + 0.045 * spread) * TAU];
    };
  },
  // A skin that swells and closes several times.
  (pick) => {
    const swells = Math.round(pick(2, 4)) + 0.5;
    const ribs = Math.round(pick(3, 7));
    return (u, v) => [
      (0.24 + 0.76 * Math.abs(Math.sin(u * Math.PI * swells)) ** 0.8) * (0.9 + 0.1 * Math.cos(v * TAU * ribs)),
      v * TAU,
    ];
  },
  // Discs on one shaft.
  (pick) => {
    const discs = Math.round(pick(7, 13));
    const beat = pick(0.8, 1.9);
    return (u, v, i) => {
      if (i % 6 === 0) return [0.07, v * TAU];
      const disc = Math.round(u * discs) / discs;
      return [(0.34 + 0.62 * wave(disc * beat)) * (i % 3 === 0 ? Math.sqrt((v * 7) % 1) : 1), v * TAU];
    };
  },
  // A square beam that turns on itself.
  (pick) => {
    const turn = pick(0.35, 0.95);
    const cells = Math.round(pick(6, 10));
    return (u, v, i) => {
      const side = v * 4;
      const along = i % 3 === 0 ? 0 : (side % 1) * 2 - 1;
      const corner = i % 3 === 0 ? Math.PI / 4 : Math.atan(along);
      const radius = 0.68 * Math.hypot(1, i % 3 === 0 ? 1 : along) * (0.86 + 0.14 * wave(u * cells));
      return [radius, (Math.floor(side) / 4) * TAU + corner + u * turn * TAU];
    };
  },
  // Blades around the axis.
  (pick) => {
    const blades = Math.round(pick(3, 6));
    const turn = pick(0.4, 1.2);
    return (u, v, i) => [
      Math.sqrt(((i * GOLDEN * 7) % 1) * 0.96 + 0.04) * (0.72 + 0.26 * wave(u * 1.5)),
      ((Math.floor(v * blades) + 0.05 * Math.sin(i)) / blades + turn * u) * TAU,
    ];
  },
  // One thread that loops along the axis, with a thin sleeve.
  (pick) => {
    const loops = Math.round(pick(5, 9));
    const sway = pick(1, 2.6);
    return (u, v, i) => {
      const at = u * loops * TAU;
      return [0.5 + 0.38 * Math.sin(at * 0.5 * sway) + 0.09 * Math.cos(v * TAU), at + (i % 2) * Math.PI + 0.2 * Math.sin(v * TAU)];
    };
  },
];

const shapes = new Map<string, ConstructShape>();
const KEPT = 80;

export function constructShape(id: string): ConstructShape {
  const known = shapes.get(id);
  if (known) return known;
  const random = randomFrom(hashOf(id));
  const pick = (min: number, max: number) => min + random() * (max - min);
  const body = BODIES[hashOf(lineOf(id)) % BODIES.length]!(pick);
  const start = random();
  const points = new Float32Array(CONSTRUCT_POINTS * 3);
  for (let i = 0; i < CONSTRUCT_POINTS; i++) {
    const u = (i + 0.5) / CONSTRUCT_POINTS;
    const v = (start + i * GOLDEN) % 1;
    const [radius, angle] = body(u, v, i);
    // Both ends close, so the body reads as one thing and not as a slice.
    const close = Math.min(1, Math.sin(Math.min(u, 1 - u) * Math.PI) * 5) ** 0.5;
    const r = Math.min(0.98, Math.max(0, radius)) * close;
    points[i * 3] = u * 2 - 1;
    points[i * 3 + 1] = Math.cos(angle) * r;
    points[i * 3 + 2] = Math.sin(angle) * r;
  }
  const shape = { points, links: linksOf(points) };
  if (shapes.size >= KEPT) shapes.delete(shapes.keys().next().value!);
  shapes.set(id, shape);
  return shape;
}

/** x is drawn about twice as long as y: distances are measured as they look. */
const LONG = 1.9;
const REACH = 0.2;

function linksOf(points: Float32Array): Uint16Array {
  const links: number[] = [];
  // Points are in order along the axis: only the next ones can be close.
  for (let i = 0; i < CONSTRUCT_POINTS; i++) {
    const near: [number, number][] = [];
    for (let j = i + 1; j < CONSTRUCT_POINTS; j++) {
      const dx = (points[j * 3]! - points[i * 3]!) * LONG;
      if (dx > REACH) break;
      const d = Math.hypot(dx, points[j * 3 + 1]! - points[i * 3 + 1]!, points[j * 3 + 2]! - points[i * 3 + 2]!);
      if (d < REACH) near.push([d, j]);
    }
    near.sort((a, b) => a[0] - b[0]);
    for (const [, j] of near.slice(0, 2)) links.push(i, j);
  }
  return Uint16Array.from(links);
}
