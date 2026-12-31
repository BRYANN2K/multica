/**
 * The hall the home is seen from: a dark room of square points whose far wall
 * is cut by a door, and behind the door the lit chamber where the shrine
 * stands. Same units as the shrine: it stands at 0, the camera rests at z 8.
 */

import { createRandom } from "./random";

/** The opening: how far in front of the shrine, half its width, its top. */
export const DOOR = { z: 3.56, half: 0.83, top: 1.24 } as const;
/** The foot of everything. */
export const GROUND = -0.815;
/** Half the width of the hall, and where the chamber ends. */
export const HALL_HALF = 2.9;
export const CHAMBER_Z = -1.93;

/** How far back the hall goes: the camera arrives from there. */
const BACK = 15;
/** Between two squares of the same streak. */
const STREAK = 0.026;

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const hash = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
const noise = (x: number, y: number) => {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const u = smooth(0, 1, x - i);
  const v = smooth(0, 1, y - j);
  const row = (k: number) => hash(i, k) + (hash(i + 1, k) - hash(i, k)) * u;
  return row(j) + (row(j + 1) - row(j)) * v;
};
/** Where a scanner found something, and where it found nothing. */
const worn = (x: number, y: number) =>
  0.55 * noise(x, y) + 0.3 * noise(x * 2.1 + 9, y * 2.1) + 0.15 * noise(x * 4.3, y * 4.3 + 5);

/** x, y, z, kind: 4 is the hall, 7 the chamber. The fraction is the point's own light. */
export function hallPoints(random = createRandom(13)): number[] {
  const out: number[] = [];
  const put = (kind: number, x: number, y: number, z: number, light: number) =>
    void out.push(x, y, z, kind + Math.min(0.98, Math.max(0.01, light)));
  /** A few squares above one another, fading upward. */
  const streak = (x: number, y: number, z: number, light: number, length: number) => {
    const count = 1 + Math.floor(length / STREAK);
    for (let i = 0; i < count; i++) put(4, x, y + i * STREAK, z, light * (1 - (0.7 * i) / count));
  };
  const long = () => random() ** 3 * 0.26;

  // The side walls, mostly lost in the dark.
  for (let i = 0; i < 60_000; i++) {
    const side = random() < 0.5 ? -1 : 1;
    const z = DOOR.z + random() * (BACK - DOOR.z);
    const y = GROUND + random() * 3.1;
    const n = worn(z * 1.15 + side * 7, y * 1.3 + 4);
    if (random() > smooth(0.52, 0.76, n) * 0.7) continue;
    const x = side * (HALL_HALF + 0.09 * Math.floor(noise(z * 1.4, side * 4) * 4));
    streak(x, y, z, 0.1 + 0.75 * n * random(), long());
  }
  // The wall of the door.
  for (let i = 0; i < 26_000; i++) {
    const x = (random() * 2 - 1) * (HALL_HALF + 0.2);
    const y = GROUND + random() * 3.1;
    if (Math.abs(x) < DOOR.half + 0.3 && y < DOOR.top + 0.34) continue;
    const n = worn(x * 1.55 + 40, y * 1.2 + 2);
    if (random() > smooth(0.54, 0.84, n) * 0.6 + 0.01) continue;
    streak(x, y, DOOR.z, 0.08 + 0.7 * n * random(), long());
  }
  // Its frame: two pillars, brighter on their edges.
  for (let i = 0; i < 9_000; i++) {
    const side = random() < 0.5 ? -1 : 1;
    const e = random();
    const y = GROUND + random() ** 0.9 * (DOOR.top - GROUND + 0.36);
    const n = noise(y * 3.3, side * 9 + e);
    if (random() > 0.12 + 0.8 * smooth(0.25, 0.8, n)) continue;
    const edge = e < 0.12 || e > 0.9 ? 0.45 * random() : 0;
    const head = y > DOOR.top + 0.05 ? 0.4 * random() : 0;
    streak(side * (DOOR.half + 0.02 + 0.2 * e), y, DOOR.z + 0.06 * e, 0.12 + 0.5 * n * random() * random() + edge + head, long() * 0.5);
  }
  // The edge of the opening, all around.
  for (let i = 0; i < 1_500; i++) {
    const z = DOOR.z - random() ** 2 * 0.4;
    if (random() < 0.72) put(4, (random() < 0.5 ? -1 : 1) * DOOR.half, GROUND + random() * (DOOR.top - GROUND), z, 0.25 + 0.55 * random());
    else put(4, (random() * 2 - 1) * DOOR.half, DOOR.top, z, 0.2 + 0.5 * random());
  }
  // Two bars of light over it.
  for (let i = 0; i < 800; i++) {
    const x = (random() * 2 - 1) * (DOOR.half - 0.08);
    if (Math.abs(x - 0.2) < 0.06 || noise(x * 6, 3) < 0.3) continue;
    put(4, x, DOOR.top + 0.31 + random() * 0.03, DOOR.z + 0.05, 0.3 + 0.6 * random());
  }
  // The floor where it was walked on: patches of fine points, in rows.
  for (let i = 0; i < 60_000; i++) {
    const z = DOOR.z + random() ** 0.8 * 9;
    const x = (random() * 2 - 1) * HALL_HALF;
    const n = worn(x * 1.3 + 3, z * 0.62 + 8);
    if (random() > smooth(0.47, 0.8, n) * 0.8 + 0.01) continue;
    const row = Math.round(z * 24) / 24;
    const hot = smooth(0.6, 0.8, n) * smooth(0.35, 0.8, noise(x * 3.9, z * 0.75 + 20));
    put(4, x, GROUND, row, 0.08 + 0.5 * n * random() + 0.4 * hot * random());
  }
  // Stakes along the way.
  for (const side of [-1, 1]) {
    for (let row = 0; row < 2; row++) {
      for (let j = 0; j < 46; j++) {
        const z = DOOR.z + 0.3 + j * 0.235;
        const x = side * (1.62 + row * 0.86 + hash(j, row + side) * 0.07);
        const height = 0.09 + 0.12 * hash(j, row * 3 + side);
        const light = 0.45 + 0.5 * hash(j, row + 7);
        for (let q = 0; q < 16; q++) put(4, x + q * 0.0015 * side, GROUND + (q / 16) * height, z, light);
      }
    }
  }
  // The chamber: rows of light on its far wall, a floor.
  for (let i = 0; i < 15_000; i++) {
    const x = (random() * 2 - 1) * 1.75;
    const row = Math.round(random() * 3.3 * 19) / 19;
    const y = GROUND + row;
    const lit = noise(3, row * 6.7);
    if (random() > 0.2 + 0.6 * smooth(0.35, 0.8, noise(x * 1.2 + 60, row * 3.4) * 0.5 + lit * 0.6)) continue;
    // Quieter right behind the shrine.
    const behind = 1 - 0.6 * Math.exp(-((x / 1.3) ** 4) - ((y - 0.2) / 1.1) ** 4);
    put(7, x, y, CHAMBER_Z, (0.1 + 0.5 * lit * random() + (lit > 0.72 ? 0.35 * random() : 0)) * behind);
  }
  for (let i = 0; i < 5_000; i++) {
    const x = (random() * 2 - 1) * 1.9;
    const z = DOOR.z - random() * (DOOR.z - CHAMBER_Z);
    const n = worn(x * 2 + 90, z * 1.35);
    if (random() > 0.14 + smooth(0.4, 0.75, n)) continue;
    put(7, x, GROUND, z, 0.1 + 0.6 * n * random());
  }
  // The dust that rises around the shrine.
  for (let i = 0; i < 900; i++) out.push((random() - 0.5) * 5, random(), (random() - 0.5) * 9 + 2, 6 + random() * 0.98);
  return out;
}
