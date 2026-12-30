import { CHAMBER_Z, DOOR, KIND } from "./dimensions";
import type { PointCloud } from "./points";
import { hash, noise, patches, smoothstep } from "./random";

/** Loop turns between two pauses: a few milliseconds of work. */
const PACE = 4096;
const { z: DZ, halfWidth: DW, height: DH } = DOOR;

/** What a scanner would bring back of the hall, the door and the room behind it. */
export function* hall(cloud: PointCloud, random: () => number): Generator<void> {
  // Floor: rows, worn patches, long strokes towards the door.
  for (let i = 0; i < 420000; i++) {
    if (i % PACE === 0) yield;
    const z = 0.9 + Math.pow(random(), 1.35) * (DZ - 0.9);
    const x = (random() * 2 - 1) * (3.2 + z * 0.85);
    const pitch = (0.6 + z * 0.13) / 26;
    const row = Math.round(z / pitch) * pitch;
    const n = patches(x * 0.85 + 3, z * 0.42 + 8);
    const m = noise(x * 2.6, z * 0.5 + 20);
    const aisle = Math.abs(x) < 1.3 ? 0.5 : 1;
    const kept = smoothstep(0.47, 0.8, n) * aisle + 0.05 * aisle;
    if (random() > kept + 0.014) continue;
    const hot = smoothstep(0.64, 0.82, n) * smoothstep(0.35, 0.8, m);
    cloud.put(
      x + random() * 0.012,
      random() < 0.06 ? random() * 0.1 : random() * 0.012,
      row + random() * 0.012,
      0.0082 + 0.003 * hot,
      0.13 + 0.62 * n * random() + hot * 1.5,
      1 + random() * (random() < 0.12 ? 5 : 1.1),
      KIND.hall,
    );
  }

  // Posts along the sides.
  for (const side of [-1, 1]) {
    for (let rank = 0; rank < 2; rank++) {
      for (let j = 0; j < 17; j++) {
        const z = 1.5 + j * 0.34;
        const x = side * (2.5 + rank * 1.35 + hash(j, rank + side) * 0.1);
        const tall = 0.12 + 0.16 * hash(j, rank * 3 + side);
        for (let q = 0; q < 14; q++) {
          cloud.put(x + random() * 0.012 + q * 0.002 * side, (q / 14) * tall, z, 0.012, 0.35 + 0.5 * hash(j, rank + 7), 2, KIND.hall);
        }
      }
    }
  }

  // Side walls, mostly lost in the dark.
  for (let i = 0; i < 170000; i++) {
    if (i % PACE === 0) yield;
    const side = random() < 0.5 ? -1 : 1;
    const z = 1.6 + random() * (DZ - 1.6);
    const y = random() * 4.4;
    const x = side * (4.3 + 0.35 * Math.floor(noise(z * 0.9, side * 4) * 4) * 0.4);
    const n = patches(z * 1.1 + side * 7, y * 0.9 + 2);
    const band = smoothstep(0.75, 1, Math.abs(Math.sin(y * 2.15 + side)));
    const kept = smoothstep(0.52, 0.82, n) * 0.8 + band * 0.13 * smoothstep(0.4, 0.6, noise(z * 1.4, y * 0.3 + side * 5));
    if (random() > kept) continue;
    cloud.put(
      x,
      Math.round(y * 34) / 34,
      z,
      0.0088,
      0.08 + 0.34 * n * random() + band * 0.3 * random(),
      1.4 + random() * random() * 11,
      KIND.hall,
    );
  }

  // The wall of the door.
  for (let i = 0; i < 110000; i++) {
    if (i % PACE === 0) yield;
    const x = (random() * 2 - 1) * 4.6;
    const y = random() * 4.6;
    if (Math.abs(x) < DW + 0.42 && y < DH + 0.5) continue;
    const n = patches(x * 1.05 + 40, y * 0.8);
    if (random() > smoothstep(0.55, 0.86, n) * 0.7 + 0.012) continue;
    cloud.put(x, Math.round(y * 30) / 30, DZ - 0.05, 0.0095, 0.07 + 0.36 * n * random(), 1.4 + random() * random() * 12, KIND.hall);
  }

  // Its frame.
  for (let i = 0; i < 50000; i++) {
    if (i % PACE === 0) yield;
    const side = random() < 0.5 ? -1 : 1;
    const y = Math.pow(random(), 0.9) * (DH + 0.55);
    const e = random();
    const x = side * (DW + 0.42 - e * e * 0.3);
    const n = noise(y * 2.2, side * 9 + e);
    if (random() > 0.05 + 0.95 * smoothstep(0.25, 0.8, n) * (e < 0.2 ? 1 : 0.7)) continue;
    cloud.put(
      x,
      y,
      DZ - 0.06 - e * 0.12,
      0.0095,
      0.08 + 0.5 * n * random() * random() + (e < 0.1 ? 0.45 * random() : 0) + (y > DH + 0.05 ? 0.8 * random() : 0),
      1.2 + random() * random() * 7,
      KIND.hall,
    );
  }

  // The lintel.
  for (let i = 0; i < 5200; i++) {
    if (i % PACE === 0) yield;
    const x = (random() * 2 - 1) * (DW + 0.42);
    if (random() < 0.45) {
      if (noise(x * 4, 3) < 0.42) continue;
      cloud.put(x, DH + 0.44 + random() * 0.06, DZ - 0.1, 0.009, 0.35 + 0.6 * random(), 1.6, KIND.hall);
    } else {
      cloud.put(
        x,
        DH + 0.8 + Math.round(random() * 7) * 0.09,
        DZ - 0.4 - random(),
        0.013,
        0.2 + 0.5 * random() * noise(x * 3, 8),
        1.6,
        KIND.hall,
      );
    }
  }

  // Inside edge of the frame.
  for (let i = 0; i < 6000; i++) {
    if (i % PACE === 0) yield;
    const side = random() < 0.5 ? -1 : 1;
    const z = DZ + random() * 0.6;
    cloud.put(side * DW, random() * DH, z, 0.011, 0.12 + 0.3 * random() * (z < DZ + 0.06 ? 2 : 1), 2, KIND.chamber);
  }

  // The room behind: rows of light on its far wall, dimmed around the shrine.
  for (let i = 0; i < 150000; i++) {
    if (i % PACE === 0) yield;
    const x = (random() * 2 - 1) * 4.2;
    const y = random() * 6.4;
    const row = Math.round(y * 15) / 15;
    const n = noise(x * 0.8 + 60, row * 2.3);
    const b = noise(3, row * 4.5);
    if (random() > 0.24 + 0.6 * smoothstep(0.35, 0.8, n * 0.5 + b * 0.6)) continue;
    cloud.put(
      x,
      row + (random() - 0.5) * 0.02,
      CHAMBER_Z + random() * 0.1,
      0.0135,
      (0.07 + 0.34 * b * random() + (b > 0.72 ? 0.3 * random() : 0)) *
        (1 - 0.62 * Math.exp(-Math.pow(x / 2.3, 4) - Math.pow((y - 1.9) / 1.9, 4))),
      1 + random() * 1.2,
      KIND.chamber,
    );
  }

  // Its floor.
  for (let i = 0; i < 50000; i++) {
    if (i % PACE === 0) yield;
    const x = (random() * 2 - 1) * 4;
    const z = DZ + 0.2 + random() * (CHAMBER_Z - DZ - 0.2);
    const n = patches(x * 1.3 + 90, z * 0.9);
    if (random() > 0.16 + smoothstep(0.4, 0.75, n)) continue;
    cloud.put(x, random() * 0.02, z, 0.0105, 0.1 + 0.5 * n * random(), 1.2, KIND.chamber);
  }

  // The beam that sweeps: its height is set by the shader.
  for (let i = 0; i < 4200; i++) {
    cloud.put((random() * 2 - 1) * 3.4, 0, 10 + random() * 0.05, 0.012, 0.5 + 0.5 * random(), 1, KIND.beam);
  }
}
