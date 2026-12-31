/** A light as a still picture: drawn once per look and theme, then reused. */

import { SoulBody } from "./soul-body";
import { onSoulTheme, soulPalette } from "./soul-loop";
import type { SoulActivity } from "./soul-orb";
import type { ResolvedLight } from "./soul-light";
import { soulShapeKey } from "./soul-shape";

const KEPT = 400;
const MAX_DPR = 2;
const pictures = new Map<string, string>();

/** Null where nothing can be drawn (no canvas: a server, a test). */
export function soulStill(light: ResolvedLight, size: number, activity: SoulActivity = "rest"): string | null {
  if (typeof window === "undefined" || typeof window.CanvasRenderingContext2D === "undefined") return null;
  const palette = soulPalette();
  const pixels = Math.round(size * Math.min(MAX_DPR, window.devicePixelRatio || 1));
  const key = `${soulShapeKey(light.letters, light.seed, light.weave ?? undefined)}|${light.hue}|${activity}|${pixels}|${size}|${palette.version}`;
  const found = pictures.get(key);
  if (found) return found;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = pixels;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const look = { seed: light.seed, weave: light.weave, hue: light.hue };
  const body = new SoulBody(light.letters, null, activity, look);
  body.set(light.letters, null, activity, true, look);
  body.draw(context, pixels, size, palette);
  const picture = canvas.toDataURL("image/png");
  pictures.set(key, picture);
  if (pictures.size > KEPT) pictures.delete(pictures.keys().next().value!);
  return picture;
}

/** For `useSyncExternalStore`: changes when the theme's colors do. */
export const subscribeSoulTheme = (changed: () => void) =>
  typeof document === "undefined" ? () => {} : onSoulTheme(changed);
export const soulThemeVersion = () => (typeof document === "undefined" ? 0 : soulPalette().version);
