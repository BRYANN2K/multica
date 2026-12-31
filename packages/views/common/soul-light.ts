/**
 * An agent's light, resolved: what its owner chose, and for every field left
 * out, what its name makes. Pure, so every surface draws the same light.
 */

import type { AgentAvailability, Workload } from "@multica/core/agents";
import type { AgentLight } from "@multica/core/types";
import type { SoulActivity } from "./soul-orb";
import { letterHashOf } from "./soul-shape";

/** The bounds the server enforces. */
export const LIGHT_LETTERS_MAX = 24;
export const LIGHT_SEED_MAX = 9999;
export const LIGHT_WEAVE_MAX = 4;
export const LIGHT_HUE_MAX = 359;

export interface ResolvedLight {
  /** What shapes the body. */
  letters: string;
  /** 0 is the body the letters make by themselves. */
  seed: number;
  /** Null: the letters pick how the threads are laid. */
  weave: number | null;
  /** Degrees on the oklch wheel. */
  hue: number;
}

/** The part of an agent that decides its light. */
export interface LightSource {
  name: string;
  light?: (AgentLight & { picture?: boolean }) | null;
}

const segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter() : null;

/** What a reader counts as characters. */
export function lightLetters(text: string): string[] {
  return segmenter ? Array.from(segmenter.segment(text), (part) => part.segment) : [...text];
}

const whole = (value: unknown, max: number): number | undefined =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max ? value : undefined;

/**
 * `name` is what an agent's light is made from when it has no letters of its
 * own: pass `soulNameOf` to tell namesakes apart. Values out of bounds, which a
 * newer server could send, count as absent.
 */
export function lightOf(agent: LightSource, name: string = agent.name): ResolvedLight {
  const light = agent.light ?? {};
  const own = typeof light.letters === "string" ? lightLetters(light.letters.trim()).slice(0, LIGHT_LETTERS_MAX).join("") : "";
  const letters = own || name;
  return {
    letters,
    seed: whole(light.seed, LIGHT_SEED_MAX) ?? 0,
    weave: whole(light.weave, LIGHT_WEAVE_MAX) ?? null,
    hue: whole(light.hue, LIGHT_HUE_MAX) ?? letterHashOf(letters) % (LIGHT_HUE_MAX + 1),
  };
}

/** Whether the agent's owner put its picture back in place of the light. */
export function showsPicture(agent: LightSource): boolean {
  return agent.light?.picture === true;
}

/** Another body and another color for the same letters. */
export function randomLight(light: AgentLight, random: () => number = Math.random): AgentLight {
  const pick = (max: number) => Math.min(max, Math.floor(random() * (max + 1)));
  return {
    ...light,
    seed: 1 + pick(LIGHT_SEED_MAX - 1),
    weave: pick(LIGHT_WEAVE_MAX),
    hue: pick(LIGHT_HUE_MAX),
  };
}

/** What to store: absent fields are left out, and a light that sets nothing is none. */
export function storedLight<T extends AgentLight & { picture?: boolean }>(light: T): T | null {
  const kept = Object.fromEntries(
    Object.entries(light).filter(([, value]) => value !== undefined && value !== "" && value !== false),
  ) as T;
  return Object.keys(kept).length > 0 ? kept : null;
}

/** Two lights with the same key are stored the same. */
export function lightKey(light: (AgentLight & { picture?: boolean }) | null | undefined): string {
  return JSON.stringify([light?.letters?.trim() || "", light?.seed ?? null, light?.weave ?? null, light?.hue ?? null, !!light?.picture]);
}

/** What an agent's light shows when no run is being followed step by step. */
export function soulStateOf({
  archived = false,
  unbound = false,
  availability,
  workload,
  outOfQuota = false,
}: {
  archived?: boolean;
  /** No machine to run on. */
  unbound?: boolean;
  availability?: AgentAvailability;
  workload?: Workload;
  outOfQuota?: boolean;
}): SoulActivity {
  if (archived || unbound || availability === "archived") return "asleep";
  if (availability === "offline") return "offline";
  if (outOfQuota) return "quota";
  // Which tool is in hand is only known inside a run: at work reads as thought.
  if (workload === "working") return "thinking";
  return workload === "queued" ? "waiting" : "rest";
}
