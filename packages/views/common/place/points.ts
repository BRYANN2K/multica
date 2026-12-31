/**
 * The points of the place, as x, y, z, kind quadruples. The fraction of `w`
 * carries each point's own light, the integer part what it belongs to:
 * 0 and 1 the floor (loose, then in ribs), 2 the wall behind, 3 the shrine,
 * 4 the hall, 5 the light's body, 6 the dust, 7 the chamber behind the door.
 */

import { hallPoints } from "./hall";
import { createRandom } from "./random";

export const FLOOR_POINTS = 88_000;
export const WALL_POINTS = 26_000;
const WALL_ROWS = 58;

/** The floor of square points, and the far wall of scanning lines. */
export function floorPoints(random = createRandom(7)): Float32Array {
  const out = new Float32Array((FLOOR_POINTS + WALL_POINTS) * 4);
  for (let i = 0; i < FLOOR_POINTS; i++) {
    const rib = random() < 0.66;
    const across = rib
      ? Math.floor(random() * 40) - 20 + (random() + random() + random() - 1.5) * 0.13
      : random() * 40 - 20;
    out.set([across, random(), random(), rib ? 1 : 0], i * 4);
  }
  for (let i = 0; i < WALL_POINTS; i++) {
    const row = Math.floor(random() * WALL_ROWS);
    out.set([random() * 2 - 1, row / WALL_ROWS, random(), 2], (FLOOR_POINTS + i) * 4);
  }
  return out;
}

type Vec = [number, number, number];

const YAW = 0.42;

/** The shrine: a curved roof on four walls, two poles and a jewel. */
export function shrinePoints(random = createRandom(11)): number[] {
  const out: number[] = [];
  const cs = Math.cos(YAW);
  const sn = Math.sin(YAW);
  const turn = (face: number, [x, y, z]: Vec): Vec => {
    for (let f = face; f--; ) [x, z] = [z, -x];
    return [x, y, z];
  };
  /** Faces turned away are fainter. */
  const show = (face: number) => {
    const [x, , z] = turn(face, [0, 0, 1]);
    return -x * sn + z * cs > -0.02 ? 1 : 0.3;
  };
  const jitter = () => (random() + random() + random() - 1.5) * 0.022;
  const put = ([x, y, z]: Vec, light: number) => {
    const grain = Math.sin(x * 7.3 + z * 4.1) * Math.sin(y * 9 + x * 3.7) * 0.5 + 0.5;
    if (random() > 0.34 + 0.75 * grain) return;
    x += jitter();
    y += jitter();
    z += jitter();
    out.push(x * cs + z * sn, y, -x * sn + z * cs, 3 + Math.min(0.98, light * (0.2 + 1.1 * random() * random() + 0.25 * grain)));
  };
  const roof = (face: number, u: number, q: number): Vec => {
    const wide = 0.115 + u ** 1.65;
    const k = Math.abs(q) ** 4;
    return turn(face, [q * wide * (1 + 0.07 * k * u ** 3), 0.98 - 0.8 * u ** 0.62 + 0.19 * k * u ** 3.5, wide * (1 + 0.05 * k * u ** 3)]);
  };
  const line = (at: (t: number) => Vec, count: number, light: number) => {
    for (let i = 0; i < count; i++) put(at(random()), light);
  };
  for (let f = 0; f < 4; f++) {
    const lit = show(f);
    const edge = Math.max(lit, show((f + 1) % 4));
    for (let i = 0; i < 1500; i++) {
      const u = Math.sqrt(random());
      put(roof(f, Math.ceil(u * 15) / 15, -1 + 2 * random()), 0.62 * lit * (0.35 + 0.65 * u));
    }
    for (let j = -4; j < 5; j++) line((t) => roof(f, 0.05 + t * 0.95, j / 5), 70, 0.36 * lit);
    line((t) => roof(f, 1, -1 + 2 * t), 420, 0.9 * lit);
    line(
      (t) => {
        const [x, y, z] = roof(f, 1, -1 + 2 * t);
        return [x * 0.985, y - 0.075, z * 0.985];
      },
      220,
      0.55 * lit,
    );
    line((t) => roof(f, 0.02, -1 + 2 * t), 40, 0.8 * lit);
    line((t) => roof(f, 0.09, -1 + 2 * t), 40, 0.7 * lit);
    line((t) => roof(f, t, 1), 300, 0.95 * edge);
    const wall = (q: number, y: number, d = 0.54): Vec => turn(f, [q * d, y, d]);
    line((t) => wall(1, 0.16 - 0.68 * t), 170, 0.95 * edge);
    line((t) => wall(-1 + 2 * t, -0.52), 150, 0.8 * lit);
    line((t) => wall(-1 + 2 * t, 0.13), 130, 0.7 * lit);
    line((t) => wall(-1 + 2 * t, 0.02), 110, 0.5 * lit);
    for (const q of [-0.5, 0.5]) line((t) => wall(q, 0.02 - 0.54 * t), 80, 0.6 * lit);
    for (let i = 1; i < 9; i++) {
      for (let j = 1; j < 20; j++) {
        const q = -1 + j / 10;
        if (Math.abs(q) < 0.48 || (i + j) % 2) continue;
        put(wall(q, 0.02 - (0.54 * i) / 9), 0.4 * lit);
      }
    }
    line((t) => wall(-1 + 2 * t, -0.6, 0.7), 190, 0.7 * lit);
    line((t) => wall(-1 + 2 * t, -0.7, 0.7), 170, 0.5 * lit);
  }
  for (const z of [0.44, -0.44]) {
    for (const [drop, light] of [[0, 0.85], [-0.075, 0.55]] as const) {
      line((t) => [-1.42 + 2.84 * t, -0.74 + drop, z], z > 0 ? 300 : 140, z > 0 ? light : 0.35);
    }
  }
  for (let i = 0; i < 190; i++) {
    const u = random() * 2 - 1;
    put([(random() * 2 - 1) * (1 - Math.abs(u)) * 0.085, 1.17 + u * 0.13, 0], 1);
  }
  return out;
}

/** The shrine and its hall, ready to upload. Built once, then kept. */
let kept: Float32Array | null = null;
export function placePoints(): Float32Array {
  kept ??= new Float32Array([...shrinePoints(), ...hallPoints()]);
  return kept;
}
