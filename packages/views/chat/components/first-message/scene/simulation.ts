import { SOUL_POINTS, soulShape } from "../../../../common/soul-shape";
import type { FirstSceneProps } from "../scene-props";
import { EYE_HEIGHT, KIND, LIGHT_Y, SHRINE, STRIDE } from "./dimensions";
import { clamp, createRandom, mix, smoothstep } from "./random";

export type SceneInput = Omit<FirstSceneProps, "onArrived" | "className"> & {
  /** The scene fills the whole window, the frame's rows included, not the chat alone. */
  whole?: boolean;
};

/** How long the camera takes to go through the door. */
export const LEAVE_SECONDS = 1.25;
/** Coming back, when the departure is called off. */
const RETURN_SECONDS = 0.45;
/** How long one body takes to become another. */
const MORPH_SECONDS = 0.75;
/** The light's body reaches a little past its radius. */
const REACH = 1.25;
/** Room kept between the light and the box, and between the light and the top. */
const BOX_GAP = 14;
const TOP_GAP = 8;
/** Room the choice of an agent takes above the box. */
const PICKER_ROOM = 116;
const WAVES = 4;

export interface SceneFrame {
  /** The scene, in CSS pixels. */
  width: number;
  height: number;
  /** Where the door, the light and the title stand, from the left edge. */
  centre: number;
  camera: [number, number, number];
  horizon: number;
  focal: number;
  time: number;
  boot: number;
  scanY: number;
  effort: number;
  light: [number, number, number];
  radius: number;
  waveRadius: [number, number, number, number];
  waveStrength: [number, number, number, number];
  stretch: number;
  /** How far the place steps back behind the light. */
  dim: number;
  flash: number;
  core: { x: number; y: number; radius: number; intensity: number };
  band: { y: number; half: number; strength: number };
}

const same = (a: SceneInput, b: SceneInput) =>
  a.soul === b.soul &&
  a.effort === b.effort &&
  a.picking === b.picking &&
  a.awake === b.awake &&
  a.beat === b.beat &&
  a.boxTop === b.boxTop &&
  a.leaving === b.leaving &&
  a.title?.top === b.title?.top &&
  a.title?.bottom === b.title?.bottom &&
  a.whole === b.whole &&
  a.room?.left === b.room?.left &&
  a.room?.right === b.room?.right;

/**
 * The life of the scene: what the screen asks, eased over time. Every value
 * moves from where it is, so any state can interrupt any other. Still, it
 * jumps to the end and never moves on its own.
 */
export class Simulation {
  /** The light's points, in the renderer's layout. */
  readonly soul = new Float32Array(SOUL_POINTS * STRIDE);
  /** The light's points moved since the renderer last took them. */
  soulMoved = true;

  private width = 0;
  private height = 0;
  private time = 0;
  private boot: number;
  private wake: number;
  private effort: number;
  private near: number;
  private go = 0;
  private flash = 0;
  private lift = 0;
  private fit = 1;
  /** Height the choice of an agent has for the light. */
  private room = 0;
  private centre = 0;
  private placed = false;
  private band = { y: 0, half: 1, strength: 0 };
  private pointerAt = [0, 0];
  private eased = [0, 0];
  private waves = Array.from({ length: WAVES }, () => ({ radius: 9, strength: 0 }));
  private nextWave = 0;
  private readonly from = new Float32Array(SOUL_POINTS * 3);
  private readonly now = new Float32Array(SOUL_POINTS * 3);
  private to: Float32Array;
  private morph = 1;

  constructor(
    private input: SceneInput,
    private readonly still: boolean,
  ) {
    this.boot = still ? 99 : 0;
    this.wake = input.awake ? 0.8 : 0;
    this.effort = input.effort ?? 0.5;
    this.near = input.picking ? 1 : 0;
    this.to = soulShape(input.soul);
    this.now.set(this.to);
    const random = createRandom(11);
    for (let i = 0; i < SOUL_POINTS; i++) this.soul.set([0, 0, 0, 0.0115, 0.5, 1, KIND.soul, random()], i * STRIDE);
    this.writeSoul();
    this.aimBand();
    this.band.strength = input.title ? 0.72 : 0;
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.placed = false;
  }

  /** Takes what the screen now asks. False when nothing changed. */
  update(input: SceneInput): boolean {
    const before = this.input;
    if (same(before, input)) return false;
    this.input = input;
    if (input.soul !== before.soul) {
      // From where the body is: it can change its mind halfway.
      this.from.set(this.now);
      this.to = soulShape(input.soul);
      this.morph = 0;
      this.pulse(0.35);
    }
    if (input.beat > before.beat) this.pulse(0.5);
    if (input.effort !== before.effort && input.effort !== null && before.effort !== null) {
      this.pulse(0.35 + 0.5 * input.effort);
    }
    if (input.leaving && !before.leaving) this.pulse(1);
    this.aimBand();
    return true;
  }

  /** Where the pointer stands over the scene, -1 to 1 each way. */
  pointer(x: number, y: number): void {
    this.pointerAt = [x, y];
  }

  /** Arrived and faded: nothing left to draw. */
  get done(): boolean {
    return this.input.leaving && this.go >= 1 && this.flash <= 0;
  }

  private pulse(strength: number): void {
    if (this.still) return;
    this.waves[this.nextWave] = { radius: 0.05, strength };
    this.nextWave = (this.nextWave + 1) % WAVES;
  }

  private aimBand(): void {
    const { title } = this.input;
    if (!title) return;
    this.band.y = (title.top + title.bottom) / 2;
    this.band.half = (title.bottom - title.top) * 0.95;
  }

  private writeSoul(): void {
    for (let i = 0; i < SOUL_POINTS; i++) {
      this.soul[i * STRIDE] = this.now[i * 3]!;
      this.soul[i * STRIDE + 1] = this.now[i * 3 + 1]!;
      this.soul[i * STRIDE + 2] = this.now[i * 3 + 2]!;
    }
    this.soulMoved = true;
  }

  /** The change of body runs from the top of the light to its foot. */
  private reshape(elapsed: number): void {
    if (this.morph >= 1) return;
    this.morph = this.still ? 1 : Math.min(1, this.morph + elapsed / MORPH_SECONDS);
    for (let i = 0; i < SOUL_POINTS; i++) {
      const late = (1 - this.to[i * 3 + 1]!) * 0.22;
      const t = 1 - (1 - clamp(this.morph * 1.5 - late)) ** 3;
      const swell = 1 + Math.sin(t * Math.PI) * 0.16;
      for (let k = i * 3; k < i * 3 + 3; k++) this.now[k] = mix(this.from[k]!, this.to[k]!, t) * swell;
    }
    this.writeSoul();
  }

  private view(): { camera: [number, number, number]; focal: number; horizon: number } {
    const g = this.go ** 3;
    const [x, y] = this.eased as [number, number];
    const { whole } = this.input;
    return {
      camera: [
        x * 0.42 * (1 - g) + Math.sin(this.time * 0.23) * 0.05 * (1 - g),
        EYE_HEIGHT + y * -0.12 * (1 - g) + Math.sin(this.time * 0.31) * 0.02 - g * 0.68,
        g * 11.35 + this.wake * 0.35 * (1 - this.go),
      ],
      focal: Math.min(this.height * 0.93, this.width * 0.95),
      // The whole window has the frame's rows above the door: everything sits lower.
      horizon: mix(this.height * (whole ? 0.41 : 0.35), this.height * (whole ? 0.45 : 0.42), g),
    };
  }

  /** The middle of the room left free. */
  private middle(): number {
    const { room } = this.input;
    return room ? (room.left + room.right) / 2 : this.width / 2;
  }

  /** Small and icy at the lowest effort, wide and burning at the top. */
  private lightRadius(): number {
    const breath = this.still ? 0 : 0.03 * Math.sin(this.time * 1.7) * (1 + this.effort);
    return (0.21 + 0.42 * this.effort ** 1.2) * (1 + breath);
  }

  /** How far the view rises, and how much the light shrinks, to stay whole above the box. */
  private clearance(): { lift: number; fit: number } {
    const { boxTop } = this.input;
    if (boxTop <= 0) return { lift: 0, fit: 1 };
    const { camera, focal, horizon } = this.view();
    const depth = Math.max(0.4, SHRINE.z - camera[2]);
    const centre = horizon - ((LIGHT_Y - camera[1]) / depth) * focal;
    const reach = (focal * this.lightRadius() * REACH) / depth;
    const fit = reach > 0 ? clamp((boxTop - BOX_GAP - TOP_GAP) / (2 * reach)) : 1;
    return { lift: Math.max(0, centre + reach * fit + BOX_GAP - boxTop), fit };
  }

  private pickerRoom(): number {
    const { boxTop } = this.input;
    return boxTop > 0 ? boxTop - PICKER_ROOM : this.height * 0.55;
  }

  /** Moves everything on by `elapsed` seconds. `ready` once the place has its points. */
  step(elapsed: number, ready: boolean): void {
    const { input, still } = this;
    const toward = (value: number, target: number, rate: number) =>
      still ? target : value + (target - value) * Math.min(1, elapsed * rate);

    if (!still) {
      this.time += elapsed;
      for (const wave of this.waves) {
        if (wave.strength <= 0) continue;
        wave.radius += elapsed * 5.2;
        wave.strength = Math.max(0, wave.strength - elapsed * 0.62);
      }
      this.eased = this.eased.map((value, i) => toward(value, this.pointerAt[i]!, 2.6));
      if (ready) this.boot = Math.min(99, this.boot + elapsed * (this.boot < 6 ? 4.6 : 9));

      const arrived = input.leaving && this.go >= 1;
      this.go = input.leaving
        ? Math.min(1, this.go + elapsed / LEAVE_SECONDS)
        : Math.max(0, this.go - elapsed / RETURN_SECONDS);
      this.flash = arrived ? Math.max(0, this.flash - elapsed * 1.6) : smoothstep(0.86, 1, this.go) * 0.55;
    }
    this.wake = toward(this.wake, input.awake ? 0.8 : 0, 3);
    this.near = toward(this.near, input.picking ? 1 : 0, 4.6);
    this.effort = toward(this.effort, input.effort ?? 0.5, 7);
    this.band.strength = toward(this.band.strength, input.title ? 0.72 : 0, 8);
    this.reshape(elapsed);

    const { lift, fit } = this.clearance();
    this.lift = this.placed ? toward(this.lift, lift, 9) : lift;
    this.fit = this.placed ? toward(this.fit, fit, 9) : fit;
    this.room = this.placed ? toward(this.room, this.pickerRoom(), 9) : this.pickerRoom();
    this.centre = this.placed ? toward(this.centre, this.middle(), 7) : this.middle();
    this.placed = true;
  }

  frame(): SceneFrame {
    const { width, height, still, time, go, effort } = this;
    const { camera, focal, horizon: resting } = this.view();
    const g = go ** 3;
    const horizon = resting - this.lift * (1 - g);
    const ne = this.near * this.near * (3 - 2 * this.near);

    // Chosen among: the light comes through the door, large, above the choices.
    const big = clamp((this.room - 18) * 0.42, 24, 118);
    const middle = Math.max(big + BOX_GAP, this.room * 0.5);
    const front = 5.4;
    const frontY = camera[1] + ((horizon - middle) / focal) * front;

    const light: [number, number, number] = [
      mix(0, camera[0], ne),
      mix(LIGHT_Y, frontY, ne) + Math.sin(ne * Math.PI) * 0.12,
      mix(SHRINE.z, front + camera[2], ne),
    ];
    const radius = mix(this.lightRadius() * mix(this.fit, 1, g), (big / focal) * front * (0.72 + 0.28 * effort), ne);
    const depth = Math.max(0.4, light[2] - camera[2]);
    const [w0, w1, w2, w3] = this.waves as [Wave, Wave, Wave, Wave];
    const { centre } = this;

    return {
      width,
      height,
      centre,
      camera,
      horizon,
      focal,
      time,
      boot: this.boot,
      scanY: still ? 0.62 : 0.95 + 0.75 * Math.sin(time * 0.42),
      effort,
      light,
      radius,
      waveRadius: [w0.radius, w1.radius, w2.radius, w3.radius],
      waveStrength: [w0.strength, w1.strength, w2.strength, w3.strength],
      stretch: go < 1 ? go * go * 1.6 : (this.flash / 0.55) * 1.6,
      dim: ne,
      flash: this.flash,
      core: {
        x: centre + ((light[0] - camera[0]) / depth) * focal,
        y: horizon - ((light[1] - camera[1]) / depth) * focal,
        radius: (focal * radius * 1.55) / depth,
        intensity: smoothstep(12, 13.5, this.boot) * (1 + (still ? 0 : 0.08 * Math.sin(time * 1.3))),
      },
      band: { ...this.band, strength: this.band.strength * (1 - clamp(go * 4)) },
    };
  }
}

type Wave = { radius: number; strength: number };
