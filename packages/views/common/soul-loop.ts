/** What every light shares: one frame loop, the theme's colors, and the bitmaps of the still ones. */

/** Draws one frame after `seconds`; false once nothing moves any more. */
export type SoulStep = (seconds: number) => boolean;

/** How many lights move at once; the others wait still for a place. */
export const MAX_MOVING = 8;

/** Who gets a place first: under the hand, then at work, then the rest. */
export const SOUL_RANK = { held: 0, working: 1, passing: 2 } as const;

interface Mover {
  rank: number;
  /** Draws where the movement ends, for a light that has no place to make it. */
  hold?: () => void;
  held: boolean;
}

const moving = new Map<SoulStep, Mover>();
let frame = 0;
let last = 0;
let watchingPage = false;

function tick(now: number) {
  const seconds = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
  last = now;
  // A stable sort: within a rank, who asked first keeps its place.
  const turns = [...moving].sort((a, b) => a[1].rank - b[1].rank);
  turns.forEach(([step, mover], place) => {
    if (place < MAX_MOVING) {
      mover.held = false;
      if (!step(seconds)) moving.delete(step);
    } else if (!mover.held) {
      mover.held = true;
      mover.hold?.();
    }
  });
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

export function animateSoul(
  step: SoulStep,
  { rank = SOUL_RANK.passing, hold }: { rank?: number; hold?: () => void } = {},
): () => void {
  if (!watchingPage) {
    watchingPage = true;
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) stop();
      else if (moving.size > 0) schedule();
    });
  }
  const mover = moving.get(step);
  if (mover) Object.assign(mover, { rank, hold });
  else moving.set(step, { rank, hold, held: false });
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
  /** A run that failed, and a question waiting. */
  fail: string;
  ask: string;
  /** Where an agent's own hue stands in this theme. */
  lightness: string;
  chroma: string;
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

function readPalette(): Omit<SoulPalette, "version"> {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const read = (token: string, fallback = "currentColor") => style.getPropertyValue(token).trim() || fallback;
  return {
    cold: read("--construct-cold"),
    warm: read("--construct-warm"),
    hot: read("--construct-hot"),
    trace: read("--construct-trace"),
    foreground: read("--foreground"),
    fail: read("--destructive"),
    ask: read("--warning"),
    lightness: read("--soul-lightness", "0.7"),
    chroma: read("--soul-chroma", "0.17"),
    glow: root.classList.contains("dark"),
  };
}

export function soulPalette(): SoulPalette {
  palette ??= { ...readPalette(), version };
  return palette;
}

export function onSoulTheme(redraw: () => void): () => void {
  if (!themeObserver) {
    themeObserver = new MutationObserver(() => {
      // The root's style changes for much more than colors: only those repaint.
      if (palette) {
        const next = readPalette();
        const was = palette;
        if ((Object.keys(next) as (keyof typeof next)[]).every((key) => next[key] === was[key])) return;
      }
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
