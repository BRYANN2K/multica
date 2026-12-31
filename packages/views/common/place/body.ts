import type { PlaceLight } from "@multica/core/window";
import { SOUL_POINTS, soulShape, soulShapeKey } from "../soul-shape";
import { createRandom } from "./random";

const MORPH_SECONDS = 0.75;

/**
 * The body of light of the agent in the middle. It is the body the agent has
 * everywhere (the one `SoulOrb` draws), turning into the next one when the
 * agent, or its light, changes.
 */
export class LightBody {
  /** x, y, z and the point's own seed, ready to upload. */
  readonly points = new Float32Array(SOUL_POINTS * 4);
  /** The points moved since they were last taken. */
  moved = true;

  private shape = "";
  private morph = 1;
  private to: Float32Array | null = null;
  private readonly from = new Float32Array(SOUL_POINTS * 3);
  private readonly now = new Float32Array(SOUL_POINTS * 3);

  constructor() {
    const random = createRandom(17);
    for (let i = 0; i < SOUL_POINTS; i++) this.points[i * 4 + 3] = 5 + random() * 0.98;
  }

  get empty(): boolean {
    return this.to === null;
  }

  get morphing(): boolean {
    return this.morph < 1;
  }

  /** Returns true when the body began to change into another. */
  set({ letters, seed, weave }: PlaceLight, still: boolean): boolean {
    const shape = soulShapeKey(letters, seed, weave ?? undefined);
    if (shape === this.shape) return false;
    const next = soulShape(letters, seed, weave ?? undefined);
    const first = this.to === null;
    if (first || still) {
      this.now.set(next);
      this.morph = 1;
    } else {
      // From where it is: it can change its mind halfway.
      this.from.set(this.now);
      this.morph = 0;
    }
    this.to = next;
    this.shape = shape;
    this.write();
    return !first && !still;
  }

  step(seconds: number): void {
    const to = this.to;
    if (this.morph >= 1 || !to) return;
    this.morph = Math.min(1, this.morph + seconds / MORPH_SECONDS);
    for (let i = 0; i < SOUL_POINTS; i++) {
      // The change runs from the top of the light to its foot.
      const late = (1 - to[i * 3 + 1]!) * 0.22;
      const t = 1 - (1 - Math.max(0, Math.min(1, this.morph * 1.5 - late))) ** 3;
      const swell = 1 + Math.sin(t * Math.PI) * 0.22;
      for (let k = i * 3; k < i * 3 + 3; k++) this.now[k] = (this.from[k]! + (to[k]! - this.from[k]!) * t) * swell;
    }
    this.write();
  }

  private write(): void {
    for (let i = 0; i < SOUL_POINTS; i++) {
      this.points[i * 4] = this.now[i * 3]!;
      this.points[i * 4 + 1] = this.now[i * 3 + 1]!;
      this.points[i * 4 + 2] = this.now[i * 3 + 2]!;
    }
    this.moved = true;
  }
}
