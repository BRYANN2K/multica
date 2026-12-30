/** What every light shares: one frame loop, the theme's colors, and the bitmaps of the still ones. */

/** Draws one frame after `seconds`; false once nothing moves any more. */
export type SoulStep = (seconds: number) => boolean;

const moving = new Set<SoulStep>();
let frame = 0;
let last = 0;
let watchingPage = false;

function tick(now: number) {
  const seconds = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
  last = now;
  for (const step of moving) if (!step(seconds)) moving.delete(step);
  frame = 0;
  if (moving.size > 0) schedule();
  else last = 0;
}

function schedule() {
  if (!frame && !document.hidden) frame = requestAnimationFrame(tick);
}

function stop() {
  cancelAnimationFrame(frame);
  frame = 0;
  last = 0;
}

export function animateSoul(step: SoulStep): () => void {
  if (!watchingPage) {
    watchingPage = true;
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) stop();
      else if (moving.size > 0) schedule();
    });
  }
  moving.add(step);
  schedule();
  return () => {
    moving.delete(step);
    if (moving.size === 0) stop();
  };
}

export interface SoulPalette {
  cold: string;
  warm: string;
  hot: string;
  trace: string;
  foreground: string;
  /** Light adds up on a dark page; on a light one it is ink. */
  glow: boolean;
  /** Goes up with each theme change: part of every bitmap's key. */
  version: number;
}

const KEPT = 96;
const bitmaps = new Map<string, HTMLCanvasElement>();
const themed = new Set<() => void>();
let palette: SoulPalette | null = null;
let version = 0;
let themeObserver: MutationObserver | null = null;

export function soulPalette(): SoulPalette {
  if (palette) return palette;
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const read = (token: string) => style.getPropertyValue(token).trim() || "currentColor";
  palette = {
    cold: read("--construct-cold"),
    warm: read("--construct-warm"),
    hot: read("--construct-hot"),
    trace: read("--construct-trace"),
    foreground: read("--foreground"),
    glow: root.classList.contains("dark"),
    version,
  };
  return palette;
}

export function onSoulTheme(redraw: () => void): () => void {
  if (!themeObserver) {
    themeObserver = new MutationObserver(() => {
      palette = null;
      version += 1;
      bitmaps.clear();
      for (const listener of themed) listener();
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
  }
  themed.add(redraw);
  return () => void themed.delete(redraw);
}

/** The bitmap of a still light, painted once per key. */
export function soulBitmap(key: string, pixels: number, paint: (context: CanvasRenderingContext2D) => void): HTMLCanvasElement | null {
  const found = bitmaps.get(key);
  if (found) {
    bitmaps.delete(key);
    bitmaps.set(key, found);
    return found;
  }
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = pixels;
  const context = canvas.getContext("2d");
  if (!context) return null;
  paint(context);
  bitmaps.set(key, canvas);
  if (bitmaps.size > KEPT) bitmaps.delete(bitmaps.keys().next().value!);
  return canvas;
}
