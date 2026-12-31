/**
 * The life of the place, without a screen: what the app says, eased over time,
 * turned into the numbers one frame is drawn with. Every value moves from where
 * it is, so anything can interrupt anything else. Still, it jumps to the end
 * and never moves on its own.
 */

import type { PlaceBeat, PlaceHome, PlaceOrder, PlaceSpot } from "@multica/core/window";
import { LightBody } from "./body";
import { letterHashOf } from "../soul-shape";
import { lightRgb, type Rgb } from "./colors";

/** From the first press of send until the discussion stands. */
export const DIVE_MS = 1700;
/** The share of the dive spent going through; the rest is the light landing. */
export const THROUGH = 0.68;
/** The window opens and closes again over a little longer than the dive. */
export const OPEN_MS = DIVE_MS * 1.12;
const ARRIVE_SECONDS = 2.4;
/** How fast the window shuts on a dive given up. */
const SHUT_SECONDS = 0.25;
const BEATS_KEPT = 4;
/** Two waves closer than this read as one. */
const BEAT_GAP = 0.25;
/** The columns a wave may run down. */
const LANES = [-6, -4, -3, 3, 4, 6];
/** Room the title and the agent line need above the message box. */
const TITLE_ROOM = 150;
/** Room the choice of an agent takes above the box. */
const PICKER_ROOM = 116;
/** Height of the shrine and its foot, in its own units. */
const SHRINE_HEIGHT = 2.12;
/** Between two ribs of the floor on the home, in the same units. */
const RIB = 0.6;

/** How each order stands: centre x and y, spread, depth, and where it fades. */
const ORDERS: Record<PlaceOrder, readonly [number, number, number, number, number, number]> = {
  home: [0.5, 0.31, 0.13, 0.39, 0.36, 0.44],
  chat: [0.88, 0.16, 0.17, 0.8, 0.05, 0.5],
  tasks: [0.5, 0.4, 0.13, 0.62, 0.4, 0.72],
  review: [0.36, 0.34, 0.13, 0.72, 0.42, 0.72],
  pilot: [0.17, 0.4, 0.1, 0.64, 0.44, 0.74],
};

export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SimInput {
  /** The order of the mode in front. */
  order: PlaceOrder;
  /** The shrine stands behind the first message: on the home, and nowhere else. */
  shrine: boolean;
  home: PlaceHome | null;
  /** 0 to 1. */
  strength: number;
  /** 1 is the speed it was drawn for. */
  speed: number;
  paper: boolean;
}

export interface Orb {
  x: number;
  y: number;
  r: number;
  alpha: number;
}

export interface Pass {
  /** Depth of the camera. */
  z: number;
  /** How far the floor has slid under it. */
  g: number;
  /** Strength. */
  d: number;
  /** The floor is drawn in this pass. */
  floor: boolean;
}

export interface Frame {
  /** Uniforms of 1 to 4 floats, by name. */
  uniforms: Record<string, number | readonly number[]>;
  beats: Float32Array;
  beatColors: Float32Array;
  passes: Pass[];
  shrine: boolean;
  orb: Orb | null;
  /** What the soft light over everything is made of. */
  glow: {
    color: Rgb;
    paper: boolean;
    effort: number;
    near: number;
    flash: number;
    flashAt: [number, number];
    pulse: number;
    show: boolean;
  };
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** How far the window is open onto the place, 0 to 1, `elapsed` ms into a dive. */
export function openness(elapsed: number): number {
  const t = elapsed / OPEN_MS;
  if (t <= 0 || t >= 1) return 0;
  if (t < 0.24) return t / 0.24;
  if (t < 0.78) return 1;
  return 1 - (t - 0.78) / 0.22;
}

const laneOf = (lane: PlaceBeat["lane"]): number => {
  if (typeof lane === "number") return lane;
  const seed = lane ? letterHashOf(lane) : Math.floor(Math.random() * LANES.length);
  return LANES[seed % LANES.length]!;
};

interface Wave {
  u: number;
  z: number;
  color: Rgb;
}

export class Simulation {
  readonly body = new LightBody();

  private input: SimInput = { order: "home", shrine: false, home: null, strength: 0.6, speed: 1, paper: false };
  private width = 0;
  private height = 0;
  private area: Area = { x: 0, y: 0, width: 1, height: 1 };

  private clock = 40;
  private lift = 0;
  /** The share of its full size the shrine stands at. */
  private fit = 1;
  private assembled = 0;
  private lit = 0;
  private bend = 1;
  private effort = 0.6;
  private near = 0;
  private wake = 0;
  private lookX = 0;
  private lookY = 0;
  private boot = 99;
  private arrival = 1;
  private go = 0;
  private land = 0;
  private hue: Rgb | null = null;
  private error = 0;
  private order: number[] | null = null;
  private pointerAt: [number, number] = [0, 0];
  private rings = Array.from({ length: 4 }, () => ({ radius: 9, strength: 0 }));
  private nextRing = 0;
  private waves: Wave[] = [];
  private sinceBeat = BEAT_GAP;

  /** Milliseconds into the dive, null outside one. */
  private elapsed: number | null = null;
  /** The screen being left: kept to the end even if it unmounts. */
  private leavingHome: PlaceHome | null = null;
  /** The dive is over and its screen has not gone yet. */
  private gone = false;
  /** The dive started before the screen said it was leaving. */
  private ahead = false;
  /** How far the window still stands open on a dive given up. */
  private shut = 0;
  private spot: PlaceSpot | null = null;
  private shrineShown = false;

  constructor(private readonly still = false) {}

  resize(width: number, height: number, area: Area): void {
    this.width = width;
    this.height = height;
    this.area = area;
  }

  /** The screen the place draws: the one being left while it is, none once gone. */
  private get home(): PlaceHome | null {
    if (this.elapsed !== null) return this.input.home ?? this.leavingHome;
    return this.gone ? null : this.input.home;
  }

  get diving(): boolean {
    return this.elapsed !== null;
  }

  /** How far the window is open onto the place. */
  get open(): number {
    return this.elapsed === null ? this.shut : openness(this.elapsed);
  }

  /** Something quick is happening: every frame counts. */
  get fast(): boolean {
    return this.elapsed !== null || this.shut > 0 || this.arrival < 1 || this.body.morphing || (this.near > 0.01 && this.near < 0.99);
  }

  get currentOrder(): PlaceOrder {
    if (this.elapsed !== null) return this.elapsed >= DIVE_MS * THROUGH ? "chat" : "home";
    if (this.gone) return "chat";
    return this.home ? "home" : this.input.order;
  }

  update(input: SimInput): void {
    const before = this.home;
    const was = this.input;
    this.input = input;
    const next = input.home;

    if (next?.leaving) {
      this.ahead = false;
      if (this.elapsed === null && !this.gone && !was.home?.leaving) this.startDive(next);
      else if (this.elapsed !== null) this.leavingHome = next;
    } else if (!this.ahead) {
      // Refused, or another screen came: back to where it was.
      if (next && (this.elapsed !== null || this.gone)) {
        this.elapsed = null;
        this.gone = false;
        this.go = this.land = 0;
        this.assembled = this.lit = 0;
        this.leavingHome = null;
      }
      if (!next) this.gone = false;
    }

    const home = this.home;
    if (!home) {
      this.shrineShown = false;
      return;
    }

    const morphs = this.body.set(home.light, this.still);
    if (morphs) this.pulse(0.45);

    const shrine = input.shrine;
    if (shrine && !this.shrineShown && this.elapsed === null) this.arrive();
    this.shrineShown = shrine;

    if (before && !home.leaving) {
      if (home.beat > before.beat) this.pulse(0.22);
      if (home.picking !== before.picking) this.pulse(home.picking ? 0.3 : 0.6);
      if (home.effort !== null && before.effort !== null && Math.round(home.effort * 4) !== Math.round(before.effort * 4)) {
        this.pulse(0.35 + 0.5 * home.effort);
      }
    }
  }

  private arrive(): void {
    if (this.still) return;
    this.boot = 0;
    this.arrival = 0;
    this.assembled = 0;
    this.lit = 0;
    for (const ring of this.rings) ring.strength = 0;
  }

  private startDive(home: PlaceHome): void {
    // Still, or on a page too slow for it, the screen only fades.
    if (this.still || home.quick) {
      this.gone = true;
      return;
    }
    this.elapsed = 0;
    this.shut = 0;
    this.leavingHome = home;
    this.spot = null;
    this.pulse(1);
  }

  /** Starts the dive on the press of send, ahead of the screen saying so. */
  takeOff(): void {
    const home = this.input.home;
    if (!home || this.still || home.quick || this.elapsed !== null || this.gone) return;
    this.startDive(home);
    this.ahead = true;
  }

  /** Gives a dive up: the window shuts from where it is and the screen fades. */
  skip(): void {
    if (this.elapsed === null) return;
    this.shut = this.open;
    this.elapsed = null;
    this.gone = true;
    this.ahead = false;
    this.leavingHome = null;
    this.go = this.land = 0;
  }

  /** Where the pointer stands over the place, -1 to 1 each way. */
  pointer(x: number, y: number): void {
    this.pointerAt = [x, y];
  }

  /** Where the first answer shows, in the pixels of the place. */
  landing(spot: PlaceSpot | null): void {
    if (spot) this.spot = spot;
  }

  /** Whether the dive is where the light leaves for its place. */
  get wantsLanding(): boolean {
    return this.elapsed !== null && this.elapsed >= DIVE_MS * THROUGH;
  }

  beat(beat: PlaceBeat): void {
    if (this.still) return;
    if (beat.kind === "fail") {
      this.error = 1;
      return;
    }
    if (this.sinceBeat < BEAT_GAP) return;
    this.sinceBeat = 0;
    this.waves.push({ u: laneOf(beat.lane), z: 11.4, color: lightRgb(beat.hue ?? 205, this.input.paper) });
    if (this.waves.length > BEATS_KEPT) this.waves.shift();
  }

  private pulse(strength: number): void {
    if (this.still) return;
    this.rings[this.nextRing] = { radius: 0.05, strength };
    this.nextRing = (this.nextRing + 1) % this.rings.length;
  }

  /** Moves everything on by `seconds`. A dive follows the clock even when frames are late. */
  step(seconds: number): void {
    const dt = Math.min(0.1, Math.max(0, seconds));
    const { still, input } = this;
    const toward = (value: number, target: number, rate: number) =>
      still ? target : value + (target - value) * Math.min(1, dt * rate);

    this.shut = Math.max(0, this.shut - dt / SHUT_SECONDS);
    if (this.elapsed !== null) {
      this.elapsed += Math.max(0, seconds) * 1000;
      this.go = clamp(this.elapsed / (DIVE_MS * THROUGH));
      this.land = clamp((this.elapsed - DIVE_MS * THROUGH) / (DIVE_MS * (1 - THROUGH)));
      if (this.elapsed >= OPEN_MS) {
        this.elapsed = null;
        // Ahead still: the screen never said it left, so it stays.
        this.ahead = false;
        this.gone = Boolean(input.home?.leaving);
        this.leavingHome = null;
        this.go = this.land = 0;
        this.assembled = this.lit = 0;
      }
    }

    const home = this.home;
    const order = this.currentOrder;
    const onHome = order === "home";
    const goal = ORDERS[order];
    if (!this.order) {
      this.order = [...goal];
      this.bend = onHome ? 0.12 : 1;
    }
    for (let i = 0; i < 6; i++) {
      this.order[i]! += still ? goal[i]! - this.order[i]! : (goal[i]! - this.order[i]!) * Math.min(1, dt * (this.land > 0 && this.land < 1 ? 9 : 5));
    }
    if (!still) this.clock += dt * input.speed;
    this.sinceBeat += dt;

    const present = Boolean(home) && this.land <= 0;
    const effort = home?.effort ?? (home ? 0.6 : this.effort);
    this.effort = toward(this.effort, effort, 7);
    this.near = toward(this.near, onHome && home?.picking ? 1 : 0, 4.6);
    this.wake = toward(this.wake, home?.awake && !home.leaving ? 1 : 0, 3);
    const room = this.clearance();
    this.lift = toward(this.lift, room.lift, 6);
    this.fit = toward(this.fit, room.size / room.full, 6);
    this.lookX = toward(this.lookX, this.pointerAt[0], 2.6);
    this.lookY = toward(this.lookY, this.pointerAt[1], 2.6);
    if (onHome) {
      this.boot = Math.min(99, this.boot + dt * (this.boot < 9 ? 5.2 : 30));
      this.arrival = Math.min(1, this.arrival + dt / ARRIVE_SECONDS);
    } else {
      this.boot = 99;
      this.arrival = 1;
    }
    const ready = present && this.boot > 3.6;
    this.assembled = toward(this.assembled, ready && input.shrine ? 1 : 0, onHome ? 2.6 : 9);
    this.lit = toward(this.lit, ready ? 1 : 0, onHome ? 2.6 : 9);
    if (!onHome && this.go > 0 && this.land > 0) this.assembled = this.lit = 0;
    this.bend = toward(this.bend, onHome ? 0.12 : 1, 5);

    for (const ring of this.rings) {
      if (ring.strength <= 0) continue;
      ring.radius += dt * 4.6;
      ring.strength = Math.max(0, ring.strength - dt * 0.62);
    }
    this.waves = this.waves.filter((wave) => (wave.z -= dt * (0.35 + wave.z * 0.42)) > 0.6);
    this.error = Math.max(0, this.error - dt / 0.6);

    if (home) {
      const target = lightRgb(home.light.hue, input.paper);
      this.hue = this.hue && !still ? (this.hue.map((v, i) => v + (target[i]! - v) * Math.min(1, dt * 5)) as Rgb) : target;
    }
    this.body.step(dt);
  }

  /**
   * How far the shrine rises, and how much it shrinks, to stay whole above the
   * box. `full` is its size with all the room.
   */
  private clearance(): { lift: number; size: number; full: number } {
    const { area } = this;
    const full = Math.min(area.height * 0.115, area.width * 0.104);
    const foot = area.y + (ORDERS.home[1] + 0.2) * area.height;
    const boxTop = this.home?.boxTop ?? 0;
    if (boxTop <= 0) return { lift: 0, size: full, full };
    // Room for the title when there is some; a tall box takes it, the shrine
    // then stands just over the box rather than shrinking to nothing.
    const by = Math.min(foot, Math.max(boxTop - TITLE_ROOM, Math.min(boxTop - 24, area.y + area.height * 0.34)));
    return { lift: foot - by, size: Math.max(24, Math.min(full, (by - area.y - 8) / SHRINE_HEIGHT)), full };
  }

  frame(): Frame {
    const { width, height, area, still, clock, input, go, land } = this;
    const home = this.home;
    const onHome = this.currentOrder === "home";
    const order = this.order ?? [...ORDERS[this.currentOrder]];
    const paper = input.paper;
    const ne = this.near * this.near * (3 - 2 * this.near);
    const through = go ** 3;
    const { full } = this.clearance();
    const size = full * this.fit;
    const base = { x: area.x + area.width * 0.5, by: area.y + (ORDERS.home[1] + 0.2) * area.height - this.lift };
    const arrived = 1 - (1 - this.arrival) ** 3;
    const resting = mix(16, 8, arrived) - this.wake * 0.75;
    const depth = mix(resting, 0.12, through);
    const yaw = (this.lookX * 0.085 + (still ? 0 : Math.sin(clock * 0.23) * 0.012)) * (1 - through) + (1 - arrived) * 0.1;
    const tilt = 1 + (this.lookY * 0.1 + (still ? 0 : Math.sin(clock * 0.31) * 0.01)) * (1 - through);
    const shrine = this.assembled > 0.02 || (input.shrine && Boolean(home) && onHome) || (go > 0 && input.shrine);

    // The floor is tied to the shrine's foot: looking up or down never unglues them.
    let cx = area.x + order[0]! * area.width;
    let cy = area.y + order[1]! * area.height;
    let cw = order[3]! * area.height * (onHome ? tilt : 1);
    // A smaller shrine is seen from the same height: the horizon comes down to it.
    if (onHome) cy = base.by - (cw * this.fit) / 3.3;
    const eyeRest = (base.by - cy) / size - 0.815;
    const eye = mix(eyeRest, -0.2, smooth(0.1, 0.95, go) * (onHome ? 1 : 0));
    const middle = onHome ? smooth(0, 0.8, go) : 0;
    const ox = mix(base.x, width / 2, middle);
    if (onHome) {
      cw = (eye + 0.815) * size * 3.3;
      cx = mix(cx, width / 2, middle);
    }

    const effort = this.effort;
    const hue = this.hue ?? lightRgb(205, paper);
    const saturation = 0.42 + 0.58 * Math.min(1, effort * 1.25);
    const pale: Rgb = [0.74, 0.88, 0.95];
    const light = hue.map((v, i) => mix(pale[i]!, v, paper ? 1 : saturation)) as Rgb;
    const ramp: Rgb[] = paper
      ? [[0.62, 0.72, 0.8], [0.36, 0.52, 0.64], [0.03, 0.13, 0.22]]
      : [[0.075, 0.125, 0.175], [0.2, 0.345, 0.46], [0.62, 0.8, 0.88]];
    const strength = Math.min(1, input.strength * 1.05) * (paper ? 0.8 : 0.82);

    const beats = new Float32Array(16);
    const beatColors = new Float32Array(12);
    this.waves.forEach((wave, i) => {
      beats.set([wave.u, wave.z, 0.4, Math.min(1, (11.5 - wave.z) * 0.6)], i * 4);
      beatColors.set(wave.color, i * 3);
    });

    // Going through: each point leaves a streak toward the edges.
    const speed = go > 0 && land <= 0 ? go ** 2 : (1 - arrived) * 0.35;
    const count = speed > 0.04 && shrine ? 5 : 1;
    const passes: Pass[] = [];
    for (let i = count - 1; i >= 0; i--) {
      const z = depth * (1 + i * 0.05 * speed) + i * 0.1 * speed;
      passes.push({ z, g: (8 - z) * 0.06, d: strength * (count > 1 ? [1, 0.6, 0.4, 0.26, 0.16][i]! : 1), floor: i < 3 });
    }

    let orb: Orb | null = null;
    if (!this.body.empty && ((home && this.lit > 0.02) || land > 0)) {
      const f = 8 / Math.max(0.35, depth);
      const breath = still ? 0 : 0.03 * Math.sin(clock * 3.4) * (1 + effort);
      const radius = (0.21 + 0.36 * effort ** 1.2) * (1 + breath) * size;
      const rest = [ox, cy + (eye + 0.25) * size * f, radius * f * smooth(0.55, 1, this.lit)] as const;
      const room = (home?.boxTop ?? 0) > 0 ? home!.boxTop - PICKER_ROOM - area.y : area.height * 0.55;
      const out = [base.x, area.y + room * 0.5, clamp(room * 0.38, 24, 158)] as const;
      let x = mix(rest[0], out[0], ne);
      let y = mix(rest[1], out[1], ne) - Math.sin(ne * Math.PI) * 26;
      let r = mix(rest[2], out[2] * (0.72 + 0.28 * effort) * (1 + breath), ne);
      let alpha = 1;
      if (land > 0) {
        const t = 1 - (1 - land) ** 4;
        const spot = this.spot ?? { x: base.x, y: area.y + area.height * 0.3, r: 14 };
        x = mix(width / 2, spot.x, t);
        y = mix(cy + 20, spot.y, t);
        r = mix(460, spot.r, t);
        // The turn's own light takes over where it lands.
        alpha = smooth(0, 0.25, land) * (1 - smooth(0.85, 1, land));
      } else {
        if (go > 0.86) alpha = 1 - smooth(0.92, 1, go);
        alpha *= smooth(0.6, 0.85, this.lit);
      }
      orb = { x, y, r, alpha };
    }

    const flash = land > 0 ? (1 - land) ** 3 : smooth(0.8, 1, go);
    const show = shrine && this.assembled > 0.02;

    return {
      uniforms: {
        S: [width, height],
        T: clock,
        Q: 2,
        PR: paper ? 1 : 0,
        C: [cx, cy, onHome ? RIB * size * 3.3 : order[2]! * area.width * 1.9, cw],
        X: [(order[4]! * area.height) / height + area.y / height, (order[5]! * area.height) / height + area.y / height],
        M: [ox, cy, shrine ? size : 0, eye],
        A: this.assembled,
        W: this.bend,
        YW: yaw,
        BT: this.boot,
        MK: 1 - smooth(0, 0.3, go) * (land > 0 ? 0 : 1),
        SY: still ? 0.3 : 0.35 + 0.95 * Math.sin(clock * 0.45),
        DM: ne,
        FD: onHome ? 1 : 0,
        EF: effort,
        E: this.error,
        LK: light,
        lo: ramp[0]!,
        mi: ramp[1]!,
        hi: ramp[2]!,
        WR: this.rings.map((ring) => ring.radius),
        WS: this.rings.map((ring) => ring.strength),
        OC: orb ? [orb.x, orb.y, orb.r, orb.alpha] : [0, 0, 0, 0],
      },
      beats,
      beatColors,
      passes,
      shrine,
      orb,
      glow: {
        color: light,
        paper,
        effort,
        near: ne,
        flash,
        flashAt: land > 0 && orb ? [orb.x, orb.y] : [width / 2, cy + 10],
        pulse: still ? 0 : 0.08 * Math.sin(clock * 2.6),
        show: show || orb !== null,
      },
    };
  }
}
