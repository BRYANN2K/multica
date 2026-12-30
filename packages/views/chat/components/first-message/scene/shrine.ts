import { KIND, SHRINE } from "./dimensions";
import type { PointCloud } from "./points";
import { clamp } from "./random";

type Vector = readonly [number, number, number];

const { scale: KS, y: KY, z: KZ, yaw } = SHRINE;
const COS = Math.cos(yaw);
const SIN = Math.sin(yaw);

/** One of the four faces: a quarter turn around the upright axis, `turns` times. */
function turn(turns: number, [x, y, z]: Vector): Vector {
  let across = x;
  let ahead = z;
  for (let i = 0; i < turns; i++) [across, ahead] = [ahead, -across];
  return [across, y, ahead];
}

/** The roof of face `face`: `u` runs from the top to the eave, `s` across. */
function roof(face: number, u: number, s: number): Vector {
  const width = 0.115 + Math.pow(u, 1.65);
  const corner = Math.pow(Math.abs(s), 4);
  return turn(face, [
    s * width * (1 + 0.07 * corner * u * u * u),
    0.98 - 0.8 * Math.pow(u, 0.62) + 0.19 * corner * Math.pow(u, 3.5),
    width * (1 + 0.05 * corner * u * u * u),
  ]);
}

/** How well a face shows: the ones turned away stay faint. */
function shows(face: number): number {
  const [x, y, z] = turn(face, [0, 0, 1]);
  return 0.2 * y + 0.98 * (-x * SIN + z * COS) > -0.02 ? 1 : 0.28;
}

/** The small shrine of the far room, all in points. */
export function* shrine(cloud: PointCloud, random: () => number): Generator<void> {
  const at = (point: Vector, size: number, light: number, tall: number) => {
    const [x, y, z] = point;
    cloud.put(
      (x * COS + z * SIN) * KS + (random() - 0.5) * 0.004,
      y * KS + KY,
      KZ - (-x * SIN + z * COS) * KS,
      size,
      light,
      tall,
      KIND.shrine,
    );
  };
  const dot = (point: Vector, size: number, light: number) => at(point, 0.0043 * size, 0.3 + light * 1.1 * random(), 1);
  const segment = (from: Vector, to: Vector, width: number, light: number) => {
    const length = Math.hypot(from[0] - to[0], from[1] - to[1], from[2] - to[2]);
    const count = Math.max(1, Math.round(length * (22 + width * 17)));
    const jitter = () => (random() - 0.5) * width * 0.004;
    for (let i = 0; i < count; i++) {
      const k = random();
      at(
        [
          from[0] + (to[0] - from[0]) * k + jitter(),
          from[1] + (to[1] - from[1]) * k + jitter(),
          from[2] + (to[2] - from[2]) * k + jitter(),
        ],
        0.0098,
        light * (0.6 + 1.1 * random()),
        1,
      );
    }
  };
  /** A curve drawn as `count` short segments, slightly overlapping. */
  const line = (curve: (t: number) => Vector, count: number, width: number, light: number) => {
    for (let i = 0; i < count; i++) segment(curve(i / count), curve((i + 1.03) / count), width, light);
  };

  // Roof.
  const rows = 17;
  const columns = 46;
  for (let face = 0; face < 4; face++) {
    yield;
    const v = clamp(shows(face));
    const edge = Math.max(v, shows((face + 1) % 4));
    for (let i = 1; i < rows; i++) {
      for (let j = 0; j < columns; j++) {
        const u = i / rows;
        const s = -1 + (2 * (j + 0.5)) / columns;
        if (j % 2 && u < 0.42) continue;
        const lum = 0.55 + 0.45 * Math.sin((u * 1.1 + s * 0.5 + face) * 3);
        dot(roof(face, u, s), 3.1, 0.62 * v * (0.45 + 0.55 * u) * (0.55 + 0.45 * lum));
      }
    }
    for (let j = -4; j <= 4; j++) line((t) => roof(face, 0.05 + t * 0.95, j / 5), 36, 1.6, 0.3 * v);
    for (let i = 0; i < 90; i++) {
      const u = 0.25 + random() * 0.72;
      const s = random() * 2 - 1;
      segment(roof(face, u, s), roof(face, Math.min(1, u + 0.07), s + (random() - 0.5) * 0.16), 1.3, 0.42 * v);
    }
    line((t) => roof(face, 1, -1 + 2 * t), 64, 6.5, 0.62 * v);
    const drop = (s: number): Vector => {
      const [x, y, z] = roof(face, 1, s);
      return [x * 0.985, y - 0.075, z * 0.985];
    };
    line((t) => drop(-1 + 2 * t), 64, 3, 0.4 * v);
    for (let j = 0; j <= 30; j++) segment(roof(face, 1, -1 + j / 15), drop(-1 + j / 15), 1.6, 0.4 * v);
    line((t) => roof(face, 0, -1 + 2 * t), 10, 5, 0.6 * v);
    line((t) => roof(face, 0.09, -1 + 2 * t), 10, 4, 0.5 * v);
    line((t) => roof(face, t, 1), 70, 7.5, 0.66 * edge);
  }

  // Body and the step under it. The middle of each wall stays open for the light.
  const half = 0.54;
  const top = 0.16;
  const bottom = -0.52;
  for (let face = 0; face < 4; face++) {
    yield;
    const v = shows(face);
    const edge = Math.max(v, shows((face + 1) % 4));
    const wall = (s: number, y: number, depth = half) => turn(face, [s * depth, y, depth]);
    line((t) => wall(1, top + (bottom - top) * t), 34, 9, 0.62 * edge);
    line((t) => wall(-1 + 2 * t, bottom), 40, 6, 0.6 * v);
    line((t) => wall(-1 + 2 * t, top - 0.03), 40, 3.5, 0.45 * v);
    line((t) => wall(-1 + 2 * t, top - 0.14), 40, 2.4, 0.36 * v);
    for (const s of [-0.5, 0.5]) line((t) => wall(s, top - 0.14 + (bottom - top + 0.14) * t), 24, 3.2, 0.42 * v);
    for (let i = 1; i < 10; i++) {
      for (let j = 1; j < 22; j++) {
        const s = -1 + j / 11;
        if (Math.abs(s) < 0.48 || (i + j) % 2) continue;
        dot(wall(s, top - 0.14 + ((bottom - top + 0.14) * i) / 10), 2.8, 0.55 * v);
      }
    }
    line((t) => wall(-1 + 2 * t, -0.6, 0.7), 44, 5, 0.52 * v);
    line((t) => wall(-1 + 2 * t, -0.7, 0.7), 44, 3, 0.4 * v);
    for (let j = 0; j <= 14; j++) segment(wall(-1 + j / 7, -0.6, 0.7), wall(-1 + j / 7, -0.7, 0.7), 1.8, 0.4 * v);
  }

  // The poles it is carried by.
  yield;
  for (const z of [0.44, -0.44]) {
    for (const [dy, share] of [[0, 1], [-0.075, 0.75]] as const) {
      line((t) => [-1.42 + 2.84 * t, -0.74 + dy, z], 90, z > 0 ? 7 * share : 3, z > 0 ? 0.62 * share : 0.3);
    }
  }
  for (const z of [0.44, -0.44]) {
    for (const end of [-1.42, 1.42]) segment([end, -0.74, z], [end, -0.815, z], 6, z > 0 ? 0.7 : 0.3);
  }

  // The finial.
  for (let i = 0; i < 260; i++) {
    const u = random() * 2 - 1;
    const v = (random() * 2 - 1) * (1 - Math.abs(u));
    at([v * 0.085, 1.17 + u * 0.13, (random() - 0.5) * 0.03], 0.014, 0.95, 1);
  }
}
