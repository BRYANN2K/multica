/** One light over time: where its points are, what its agent's activity does to them, and the drawing. */

import type { SoulPalette } from "./soul-loop";
import type { SoulActivity } from "./soul-orb";
import { SOUL_POINTS, soulShape, soulShapeKey } from "./soul-shape";

const TAU = Math.PI * 2;
const GOLDEN = 0.6180339887498949;
/** The pose every still light takes, so that one bitmap serves them all. */
const REST_YAW = 0.64;
const MORPH_SECONDS = 0.7;
const BLEND_SECONDS = 0.26;
const EFFORT_SECONDS = 0.12;
const WAVE_SECONDS = 0.8;
const MAX_WAVES = 5;
const BUCKETS = 8;

/** Turns per second, in radians, of what keeps moving. The others come to rest. */
const SPIN: Partial<Record<SoulActivity, number>> = {
  waiting: 0.04,
  thinking: 0.45,
  writing: 0.16,
  reading: 0.1,
  searching: 0.12,
  running: 1.1,
  editing: 0.18,
  browsing: 0.3,
};
const ONE_SHOT: Partial<Record<SoulActivity, number>> = { done: 0.9, failed: 0.6, asking: 0.4 };
/** The moment that stands for each movement when nothing moves. */
const STILL_AT: Partial<Record<SoulActivity, number>> = {
  thinking: 0.75,
  reading: 0.85,
  searching: 0.35,
  editing: 0.5,
  browsing: 0.6,
};

/** How bright a state stands against a light at rest. */
const DIM: Partial<Record<SoulActivity, number>> = {
  waiting: 0.35,
  done: 1.2,
  asking: 1.15,
  offline: 0.3,
  asleep: 0.3,
  quota: 0.6,
};

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const frac = (value: number) => value - Math.floor(value);
const easeOut = (value: number) => 1 - (1 - value) ** 3;
const mix = (from: number, to: number, at: number) => from + (to - from) * at;
const bump = (value: number) => Math.exp(-(value * value));

interface Point {
  /** Which of the body's points it is. */
  i: number;
  /** In the body's own space. */
  bx: number;
  by: number;
  bz: number;
  /** As seen: right, up, towards the reader. */
  x: number;
  y: number;
  z: number;
  alpha: number;
  size: number;
}

/** A number from 0 to 1 that only depends on `n`. */
const noise = (n: number) => frac(Math.sin(n * 127.1) * 43758.5453);

/** The height under which a drained light is still lit. */
const DRAINED_AT = -0.2;

/** Where the reading band stands: top to bottom of the body, then again. */
const bandAt = (time: number) => 1 - frac(time / 1.7) * 2;

/** Moves and lights one point, as its activity says, `time` seconds into it. */
function act(activity: SoulActivity, time: number, age: number, point: Point): void {
  switch (activity) {
    case "thinking": {
      const breath = 1 + 0.08 * Math.sin(time * 2.1);
      point.x *= breath;
      point.y *= breath;
      return;
    }
    case "reading": {
      const band = bump((point.y - bandAt(time)) / 0.16);
      point.alpha *= 0.34 + 1.4 * band;
      point.size *= 1 + 0.9 * band;
      return;
    }
    case "searching": {
      const behind = frac((Math.atan2(point.y, point.x) + time * 2.6) / TAU) * TAU;
      const beam = Math.max(0, 1 - behind / 1.3);
      point.alpha *= 0.24 + 1.7 * beam * beam;
      point.size *= 1 + 0.9 * beam;
      return;
    }
    case "running": {
      const phase = frac((Math.atan2(point.bz, point.bx) * 3) / TAU + point.by * 0.9 - time * 2.4);
      const lit = phase < 0.3 ? phase / 0.3 : 0;
      point.alpha *= 0.22 + 1.6 * lit;
      point.size *= 1 + 0.7 * lit;
      return;
    }
    case "editing": {
      const piece = Math.floor(((Math.atan2(point.bz, point.bx) + Math.PI) / TAU) * 5) + 5 * Math.floor((point.by + 1.3) / 0.6);
      const cycle = frac(time * 0.55 + frac(Math.sin(piece * 127.1) * 43758.5453));
      const out = cycle < 0.4 ? Math.sin((cycle / 0.4) * Math.PI) ** 2 : 0;
      point.x *= 1 + 0.5 * out;
      point.y *= 1 + 0.5 * out;
      point.alpha *= 1 - 0.3 * out;
      return;
    }
    case "browsing":
      point.x *= 0.82;
      point.y *= 0.82;
      point.alpha *= 0.6;
      return;
    case "waiting":
      point.alpha *= 0.4;
      return;
    case "done": {
      const at = clamp01(age / ONE_SHOT.done!);
      const scale = at < 0.5 ? mix(1.1, 0.82, at * 2) : mix(0.82, 0.94, easeOut(at * 2 - 1));
      point.x *= scale;
      point.y *= scale;
      point.alpha *= 1 + bump((at - 0.52) / 0.14);
      return;
    }
    case "failed": {
      // Breaks into slices that jump, then stay out of line.
      const at = clamp01(age / ONE_SHOT.failed!);
      const jump = at < 1 ? Math.floor(at * 9) : 9;
      const band = Math.floor((point.y + 1.4) / 0.26);
      const shift = noise(band * 7 + jump) - 0.5;
      const reach = at < 1 ? mix(0.9, 0.42, easeOut(at)) : 0.42;
      if (Math.abs(shift) > 0.16) {
        point.x = Math.round((point.x + shift * reach) / 0.11) * 0.11;
        point.size *= 1.7;
      } else {
        point.alpha *= 0.55;
      }
      return;
    }
    case "asking": {
      const tight = mix(1, 0.78, easeOut(clamp01(age / ONE_SHOT.asking!)));
      point.x *= tight;
      point.y *= tight;
      point.alpha *= 1.15;
      return;
    }
    case "offline":
      // One point in three.
      point.alpha *= point.i % 3 === 0 ? 0.85 : 0.04;
      return;
    case "asleep":
      // Lies flat and dim.
      point.y = point.y * 0.42 - 0.2;
      point.alpha *= 0.45;
      return;
    case "quota":
      // Drained from the top.
      if (point.y > DRAINED_AT) point.alpha *= 0.12;
      return;
    default:
      return;
  }
}

const chosen = new Map<number, Uint16Array>();

/** An even share of the points, without favoring any line of the weave. */
function choose(count: number): Uint16Array {
  let indices = chosen.get(count);
  if (!indices) {
    const share = count / SOUL_POINTS;
    indices = Uint16Array.from({ length: SOUL_POINTS }, (_, i) => i).filter((i) => frac(i * GOLDEN) < share);
    chosen.set(count, indices);
  }
  return indices;
}

/** Fewer points when small. */
export function soulPointCount(size: number): number {
  if (size <= 20) return 300;
  if (size <= 28) return 460;
  if (size <= 44) return 850;
  if (size <= 96) return 1500;
  return SOUL_POINTS;
}

export function colorOf(effort: number | null, palette: Pick<SoulPalette, "cold" | "warm" | "hot" | "trace">): string {
  if (effort === null) return `color-mix(in oklab, ${palette.cold} 45%, ${palette.trace})`;
  const at = Math.round(clamp01(effort) * 50) / 25;
  return at < 1
    ? `color-mix(in oklab, ${palette.warm} ${Math.round(at * 100)}%, ${palette.cold})`
    : `color-mix(in oklab, ${palette.hot} ${Math.round((at - 1) * 100)}%, ${palette.warm})`;
}

function disc(context: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string, alpha: number) {
  if (alpha <= 0 || radius <= 0) return;
  const light = context.createRadialGradient(x, y, 0, x, y, radius);
  light.addColorStop(0, color);
  // Its own color without weight: "transparent" is black, and greys a light page.
  light.addColorStop(1, `oklch(from ${color} l c h / 0)`);
  context.globalAlpha = Math.min(1, alpha);
  context.fillStyle = light;
  context.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

// Drawing is synchronous: every light can share the same scratch.
const at = { x: new Float32Array(SOUL_POINTS), y: new Float32Array(SOUL_POINTS), d: new Float32Array(SOUL_POINTS) };
const bucket = new Uint8Array(SOUL_POINTS);
const point: Point = { i: 0, bx: 0, by: 0, bz: 0, x: 0, y: 0, z: 0, alpha: 1, size: 1 };
const other: Point = { ...point };

/** What an owner chose of a light, beyond the letters that shape it. */
export interface SoulLook {
  seed?: number;
  weave?: number | null;
  /** Its own color. Absent: the light takes the color of its effort. */
  hue?: number;
}

const shapeOf = (name: string, look: SoulLook) => soulShape(name, look.seed ?? 0, look.weave ?? undefined);
const keyOfShape = (name: string, look: SoulLook) => soulShapeKey(name, look.seed ?? 0, look.weave ?? undefined);

export class SoulBody {
  private shape: string;
  private hue: number | undefined;
  private points: Float32Array;
  private from: Float32Array;
  private to: Float32Array;
  private morph = 1;
  private effort: number | null;
  private shownEffort: number;
  private activity: SoulActivity;
  private previous: SoulActivity;
  private blend = 1;
  private time = 0;
  private previousTime = 0;
  private age = Infinity;
  private yaw = REST_YAW;
  private pitch = 0;
  private turned = false;
  private spin = { x: 0, y: 0 };
  private waves: number[] = [];
  private pointer: { x: number; y: number } | null = null;
  private at = { x: 0, y: 0 };
  private open = 0;
  private still = false;

  constructor(name: string, effort: number | null, activity: SoulActivity, look: SoulLook = {}) {
    this.shape = keyOfShape(name, look);
    this.hue = look.hue;
    this.to = shapeOf(name, look);
    this.points = Float32Array.from(this.to);
    this.from = Float32Array.from(this.to);
    this.effort = effort;
    this.shownEffort = effort ?? 0;
    this.activity = activity;
    this.previous = activity;
  }

  set(name: string, effort: number | null, activity: SoulActivity, still: boolean, look: SoulLook = {}): void {
    this.still = still;
    this.hue = look.hue;
    const shape = keyOfShape(name, look);
    if (shape !== this.shape) {
      // Taken where it is: a body can change its mind halfway.
      this.from.set(this.points);
      this.to = shapeOf(name, look);
      this.shape = shape;
      this.morph = 0;
    }
    if (this.effort === null) this.shownEffort = effort ?? 0;
    this.effort = effort;
    if (activity !== this.activity) {
      this.previous = this.activity;
      this.previousTime = this.time;
      this.activity = activity;
      this.blend = 0;
      this.time = 0;
      this.age = 0;
      this.turned = false;
    }
    if (still) this.settle();
  }

  /** Where the movement under way ends: for a light that will not make it. */
  hold(): void {
    this.points.set(this.to);
    this.morph = 1;
    this.blend = 1;
    this.waves = [];
    this.age = Infinity;
  }

  private settle(): void {
    this.points.set(this.to);
    this.morph = 1;
    this.blend = 1;
    this.shownEffort = this.effort ?? 0;
    this.age = Infinity;
    this.time = STILL_AT[this.activity] ?? 0;
    this.waves = [];
    this.spin = { x: 0, y: 0 };
    this.open = this.pointer ? 1 : 0;
    if (!this.turned) {
      this.yaw = this.activity === "thinking" ? REST_YAW + 0.5 : REST_YAW;
      this.pitch = 0;
    }
  }

  /** A wave from the heart. */
  ripple(): void {
    if (this.still) return;
    this.waves.push(0);
    if (this.waves.length > MAX_WAVES) this.waves.shift();
  }

  /** Where the pointer is, from the middle, in half sizes; null when it left. */
  hover(pointer: { x: number; y: number } | null): void {
    this.pointer = pointer;
    if (pointer) this.at = pointer;
    if (this.still) this.open = pointer ? 1 : 0;
  }

  /** Turns under the hand, by the angle the hand covered. */
  turn(x: number, y: number): void {
    this.turned = true;
    this.spin = { x: 0, y: 0 };
    this.yaw += x;
    this.pitch = Math.max(-1.2, Math.min(1.2, this.pitch + y));
  }

  /** Keeps turning after the hand let go, in radians per second. */
  release(x: number, y: number): void {
    if (!this.still) this.spin = { x, y };
  }

  private get resting(): boolean {
    return SPIN[this.activity] === undefined;
  }

  private get posed(): boolean {
    return Math.abs(this.yaw - REST_YAW) < 1e-3 && Math.abs(this.pitch) < 1e-3;
  }

  moving(): boolean {
    if (this.still) return false;
    return (
      !this.resting ||
      this.morph < 1 ||
      this.blend < 1 ||
      this.age < (ONE_SHOT[this.activity] ?? 0) ||
      this.waves.length > 0 ||
      Math.abs(this.spin.x) + Math.abs(this.spin.y) > 0.02 ||
      this.open !== (this.pointer ? 1 : 0) ||
      Math.abs(this.shownEffort - (this.effort ?? 0)) > 0.005 ||
      (!this.turned && !this.posed)
    );
  }

  step(seconds: number): boolean {
    this.time += seconds;
    this.previousTime += seconds;
    this.age += seconds;
    this.blend = Math.min(1, this.blend + seconds / BLEND_SECONDS);
    this.waves = this.waves.map((age) => age + seconds).filter((age) => age < WAVE_SECONDS);

    const wanted = this.effort ?? 0;
    this.shownEffort += (wanted - this.shownEffort) * Math.min(1, seconds / EFFORT_SECONDS);
    if (Math.abs(wanted - this.shownEffort) <= 0.005) this.shownEffort = wanted;

    const openness = this.pointer ? 1 : 0;
    this.open += (openness - this.open) * Math.min(1, seconds * 12);
    if (Math.abs(openness - this.open) < 0.02) this.open = openness;

    const speed = SPIN[this.activity];
    if (Math.abs(this.spin.x) + Math.abs(this.spin.y) > 0.02) {
      this.yaw += this.spin.x * seconds;
      this.pitch = Math.max(-1.2, Math.min(1.2, this.pitch + this.spin.y * seconds));
      const slow = Math.exp(-seconds * 3);
      this.spin = { x: this.spin.x * slow, y: this.spin.y * slow };
    } else if (speed !== undefined) {
      this.yaw += speed * seconds;
    } else if (!this.turned) {
      // The shortest way back to the pose of the still ones.
      const near = REST_YAW + TAU * Math.round((this.yaw - REST_YAW) / TAU);
      const ease = Math.min(1, seconds * 8);
      this.yaw += (near - this.yaw) * ease;
      this.pitch -= this.pitch * ease;
      if (Math.abs(near - this.yaw) < 1e-3 && Math.abs(this.pitch) < 1e-3) {
        this.yaw = REST_YAW;
        this.pitch = 0;
      }
    }

    if (this.morph < 1) {
      this.morph = Math.min(1, this.morph + seconds / MORPH_SECONDS);
      for (let i = 0; i < SOUL_POINTS; i++) {
        const k = i * 3;
        const along = easeOut(clamp01(this.morph * 1.5 - (1 - this.to[k + 1]!) * 0.22));
        // Halfway, a point leaves the body before it finds its new place.
        const loose = 1 + Math.sin(along * Math.PI) * 0.16;
        for (let axis = k; axis < k + 3; axis++) this.points[axis] = mix(this.from[axis]!, this.to[axis]!, along) * loose;
      }
      if (this.morph === 1) this.points.set(this.to);
    }
    return this.moving();
  }

  /** What one bitmap of this light is known by; null while it is not at its pose. */
  restKey(): string | null {
    if (this.moving() || this.open > 0 || !this.posed) return null;
    return `${this.shape}|${this.hue ?? "-"}|${this.effort === null ? "-" : this.effort.toFixed(2)}|${this.activity}`;
  }

  draw(context: CanvasRenderingContext2D, pixels: number, size: number, palette: SoulPalette): void {
    const effort = this.effort === null ? null : this.shownEffort;
    const failing = this.activity === "failed" ? easeOut(clamp01(this.age / ONE_SHOT.failed!)) : 0;
    const own = this.hue === undefined ? colorOf(effort, palette) : `oklch(${palette.lightness} ${palette.chroma} ${this.hue})`;
    const toward = (to: string, share: number) => `color-mix(in oklab, ${to} ${Math.round(share * 100)}%, ${own})`;
    const color =
      failing > 0
        ? toward(palette.fail, failing)
        : this.activity === "offline"
          ? palette.trace
          : this.activity === "asleep"
            ? toward(palette.trace, 0.55)
            : this.activity === "quota"
              ? toward(palette.ask, 0.6)
              : own;
    const middle = pixels / 2;
    const radius = middle * (effort === null ? 0.68 : 0.54 + 0.26 * effort ** 1.2);
    const flash = this.activity === "done" && this.age < ONE_SHOT.done! ? bump((this.age / ONE_SHOT.done! - 0.52) / 0.14) : 0;
    const dim = DIM[this.activity] ?? 1;

    context.clearRect(0, 0, pixels, pixels);
    context.globalCompositeOperation = "source-over";
    disc(context, middle, middle, middle, color, (palette.glow ? 0.2 : 0.09) * Math.min(1, dim) + 0.2 * flash);
    if (palette.glow) context.globalCompositeOperation = "lighter";

    // Small or in ink, a point needs more body to be seen.
    const dot = Math.max(size <= 28 ? 1.4 : 1, Math.min(3.2, pixels / 118)) * (palette.glow ? 1 : 1.2);
    this.place(middle, radius, dot, size, palette.glow ? 0.14 : 0.34);

    context.fillStyle = color;
    const count = choose(soulPointCount(size)).length;
    for (let level = 0; level < BUCKETS; level++) {
      context.globalAlpha = (level + 1) / BUCKETS;
      context.beginPath();
      for (let i = 0; i < count; i++) {
        if (bucket[i] === level) context.rect(at.x[i]! - at.d[i]! / 2, at.y[i]! - at.d[i]! / 2, at.d[i]!, at.d[i]!);
      }
      context.fill();
    }

    this.ornaments(context, middle, radius, color, palette);

    // The heart: small and hot.
    const heart = palette.glow ? `color-mix(in oklab, ${palette.foreground} ${Math.round(72 * (1 - failing))}%, ${color})` : color;
    const beat = this.waves.length > 0 ? 1 - this.waves.at(-1)! / WAVE_SECONDS : 0;
    const gathered = this.activity === "done" ? 0.08 : 0;
    disc(context, middle, middle, radius * (0.24 + gathered + 0.1 * beat + 0.45 * flash), heart, (palette.glow ? 0.95 : 0.42) * Math.min(1, dim + flash));
    context.globalAlpha = 1;
    context.globalCompositeOperation = "source-over";
  }

  /** Every chosen point, on the canvas, with its brightness level. */
  private place(middle: number, radius: number, dot: number, size: number, faintest: number): void {
    const cosYaw = Math.cos(this.yaw + this.at.x * 0.3 * this.open);
    const sinYaw = Math.sin(this.yaw + this.at.x * 0.3 * this.open);
    const tilt = this.pitch - this.at.y * 0.3 * this.open;
    const cosPitch = Math.cos(tilt);
    const sinPitch = Math.sin(tilt);
    const blending = this.blend < 1;
    const indices = choose(soulPointCount(size));
    for (let i = 0; i < indices.length; i++) {
      const k = indices[i]! * 3;
      point.i = i;
      const bx = this.points[k]!;
      const by = this.points[k + 1]!;
      const bz = this.points[k + 2]!;
      const x = bx * cosYaw + bz * sinYaw;
      const depth = bz * cosYaw - bx * sinYaw;
      point.bx = bx;
      point.by = by;
      point.bz = bz;
      point.x = x;
      point.y = by * cosPitch - depth * sinPitch;
      point.z = by * sinPitch + depth * cosPitch;
      point.alpha = 1;
      point.size = 1;
      if (blending) Object.assign(other, point);
      act(this.activity, this.time, this.age, point);
      if (blending) {
        act(this.previous, this.previousTime, Infinity, other);
        point.x = mix(other.x, point.x, this.blend);
        point.y = mix(other.y, point.y, this.blend);
        point.alpha = mix(other.alpha, point.alpha, this.blend);
        point.size = mix(other.size, point.size, this.blend);
      }

      if (this.waves.length > 0) {
        const far = Math.hypot(bx, by, bz);
        let boost = 0;
        for (const age of this.waves) boost += bump((far - age * 1.9) / 0.14) * (1 - age / WAVE_SECONDS);
        point.x *= 1 + 0.09 * boost;
        point.y *= 1 + 0.09 * boost;
        point.alpha += boost;
        point.size *= 1 + 0.6 * boost;
      }
      if (this.open > 0) {
        const dx = point.x - this.at.x * (middle / radius);
        const dy = point.y - this.at.y * (middle / radius);
        const gap = Math.hypot(dx, dy);
        const near = Math.max(0, 1 - gap / 0.6) ** 2 * this.open;
        point.x += (dx / (gap || 1)) * 0.22 * near;
        point.y += (dy / (gap || 1)) * 0.22 * near;
        point.alpha += near * 1.2;
        point.size *= 1 + near * 0.7;
      }

      const front = clamp01((point.z + 1.1) / 2.2);
      const near = radius * (1 + point.z * 0.1);
      at.x[i] = middle + point.x * near;
      at.y[i] = middle - point.y * near;
      at.d[i] = dot * (0.65 + 0.7 * front) * point.size;
      bucket[i] = Math.min(BUCKETS - 1, Math.round(clamp01((faintest + (0.96 - faintest) * front ** 1.6) * point.alpha) * BUCKETS));
    }
  }

  /** What an activity adds around the body. */
  private ornaments(context: CanvasRenderingContext2D, middle: number, radius: number, color: string, palette: SoulPalette): void {
    const here = this.blend;
    const line = Math.max(1, radius / 34);
    const ring = (at: number, from = 0, to = TAU) => {
      context.beginPath();
      context.arc(middle, middle, Math.min(middle - line, at), from, to);
      context.stroke();
    };
    context.strokeStyle = color;
    context.fillStyle = color;
    context.lineWidth = line;

    if (this.activity === "reading") {
      const height = bandAt(this.time);
      context.globalAlpha = 0.55 * here * clamp01(1.3 - Math.abs(height));
      context.fillRect(middle - radius * 1.2, middle - height * radius - line / 2, radius * 2.4, line);
    }
    if (this.activity === "searching") {
      const angle = -this.time * 2.6;
      const reach = Math.min(middle, radius * 1.3);
      // Slices fading behind the edge: canvas has no sweep of one color to nothing.
      for (let i = 0; i < 5; i++) {
        context.globalAlpha = 0.2 * (1 - i / 5) * here;
        context.beginPath();
        context.moveTo(middle, middle);
        context.arc(middle, middle, reach, -angle - (i + 1) * 0.11, -angle - i * 0.11);
        context.fill();
      }
      context.globalAlpha = 0.8 * here;
      context.beginPath();
      context.moveTo(middle, middle);
      context.lineTo(middle + Math.cos(angle) * reach, middle - Math.sin(angle) * reach);
      context.stroke();
    }
    if (this.activity === "browsing") {
      const dot = line * 1.7;
      for (let i = 0; i < 70; i++) {
        const angle = (i / 70) * TAU;
        const x = Math.cos(angle) * 1.28;
        const y = -Math.sin(angle) * 0.46;
        context.globalAlpha = (0.14 + 0.86 * frac((angle - this.time * 2.6) / TAU) ** 3) * here;
        context.fillRect(middle + (x * 0.94 - y * 0.34) * radius - dot / 2, middle - (x * 0.34 + y * 0.94) * radius - dot / 2, dot, dot);
      }
    }
    if (this.activity === "thinking") {
      // Three arcs going round: a thought not yet said.
      context.globalAlpha = 0.6 * here;
      for (let i = 0; i < 3; i++) ring(radius * 1.24, this.time * 0.9 + (i / 3) * TAU, this.time * 0.9 + (i / 3) * TAU + 1);
    }
    if (this.activity === "waiting") {
      context.globalAlpha = 0.9 * here;
      for (let i = -1; i <= 1; i++) context.fillRect(middle + i * line * 4 - line, middle + radius * 1.16 - line, line * 2, line * 2);
    }
    if (this.activity === "done") {
      // The ring that stays once the burst is over.
      context.globalAlpha = 0.75 * here * clamp01(this.age / ONE_SHOT.done!);
      ring(radius * 1.2);
    }
    if (this.activity === "asking") {
      context.strokeStyle = palette.ask;
      context.lineWidth = line * 1.6;
      context.globalAlpha = clamp01(this.age / ONE_SHOT.asking!);
      ring(radius * 1.22);
      context.strokeStyle = color;
      context.lineWidth = line;
    }
    if (this.activity === "failed") {
      // Blocks torn off the body.
      context.globalAlpha = 0.85 * here;
      for (let i = 0; i < 5; i++) {
        const wide = radius * (0.16 + 0.3 * noise(i * 13 + 1));
        context.fillRect(middle + (noise(i * 13 + 2) - 0.5) * radius * 2.2 - wide / 2, middle + (noise(i * 13 + 3) - 0.5) * radius * 1.8, wide, Math.max(1, radius * 0.07));
      }
    }
    if (this.activity === "quota") {
      context.globalAlpha = 0.85 * here;
      context.fillRect(middle - radius, middle - DRAINED_AT * radius - line / 2, radius * 2, line);
    }
    if (this.activity === "asleep") {
      context.globalAlpha = 0.7 * here;
      ring(radius * 0.42, 0.2 * Math.PI, 0.8 * Math.PI);
    }
    const rings = this.still && this.activity === "writing" ? [0.3, 0.55] : this.waves;
    for (const age of rings) {
      const front = Math.min(middle - line, age * 1.9 * radius);
      context.globalAlpha = (this.activity === "writing" ? 0.85 : 0.35) * (1 - age / WAVE_SECONDS);
      context.beginPath();
      context.arc(middle, middle, front, 0, TAU);
      context.stroke();
    }
  }
}
