/**
 * Pure LRU pool for live design canvas webviews.
 *
 * Lot 0 memory measurements establish a cap of 2 live canvases:
 * - Switching step, task, studio or view hides the active canvas without
 *   unmounting or reloading it (`deactivateCanvas`).
 * - At most `MAX_LIVE_CANVASES` (2) stay mounted at once.
 * - Opening a 3rd canvas evicts the least recently used one while keeping its
 *   last visited address in `lastUrlByCanvas`, so returning to it opens right
 *   where the person left off.
 */
import { normalizeCanvasUrl, parseCanvasLocation } from "./index";
import { canvasOriginOf } from "./origin";

export const MAX_LIVE_CANVASES = 2;

export interface CanvasPoolEntry {
  /** Normalized canonical canvas address (`origin/c/<id>`), the pool key. */
  canvasUrl: string;
  /** The initial address passed to the webview when this live entry mounted. */
  initialUrl: string;
  /** Most recent place seen on this canvas. */
  lastUrl: string;
  /** Monotonic counter for strict LRU ordering. */
  seq: number;
}

export interface CanvasPoolState {
  readonly entries: readonly CanvasPoolEntry[];
  readonly activeCanvasUrl: string | null;
  readonly lastUrlByCanvas: Readonly<Record<string, string>>;
  readonly seq: number;
}

export function createCanvasPoolState(): CanvasPoolState {
  return {
    entries: [],
    activeCanvasUrl: null,
    lastUrlByCanvas: {},
    seq: 0,
  };
}

/** `candidate` when it is a place on this very canvas, else null. */
export function canvasTarget(canvasUrl: string, candidate: string | undefined): string | null {
  if (!candidate || !canvasOriginOf(canvasUrl)) return null;
  const place = parseCanvasLocation(candidate, canvasUrl);
  if (!place || place.canvasId !== parseCanvasLocation(canvasUrl, canvasUrl)?.canvasId) return null;
  return new URL(candidate).toString();
}

/**
 * Show `rawCanvasUrl` in the active slot. Reuses an already-live entry without
 * changing its `initialUrl` (no reload!). If adding it exceeds `maxLive`, the
 * least recently used entry is evicted while preserving its `lastUrl`.
 */
export function activateCanvas(
  state: CanvasPoolState,
  rawCanvasUrl: string,
  options?: { targetUrl?: string; maxLive?: number },
): CanvasPoolState {
  const canvasUrl = normalizeCanvasUrl(rawCanvasUrl);
  if (!canvasUrl || !canvasOriginOf(canvasUrl)) {
    return state.activeCanvasUrl === null ? state : { ...state, activeCanvasUrl: null };
  }
  const maxLive = Math.max(1, options?.maxLive ?? MAX_LIVE_CANVASES);
  const nextSeq = state.seq + 1;
  const explicitTarget = canvasTarget(canvasUrl, options?.targetUrl);
  const existing = state.entries.find((e) => e.canvasUrl === canvasUrl);

  if (existing) {
    const lastUrl = explicitTarget ?? existing.lastUrl;
    const entries = state.entries.map((entry) =>
      entry.canvasUrl === canvasUrl ? { ...entry, lastUrl, seq: nextSeq } : entry,
    );
    return {
      entries,
      activeCanvasUrl: canvasUrl,
      lastUrlByCanvas: { ...state.lastUrlByCanvas, [canvasUrl]: lastUrl },
      seq: nextSeq,
    };
  }

  const remembered = canvasTarget(canvasUrl, state.lastUrlByCanvas[canvasUrl]);
  const openAt = explicitTarget ?? remembered ?? canvasUrl;
  const entries = [...state.entries];
  if (entries.length >= maxLive) {
    // Evict the entry with the lowest `seq` (least recently used).
    let lruIndex = 0;
    for (let i = 1; i < entries.length; i++) {
      if (entries[i]!.seq < entries[lruIndex]!.seq) lruIndex = i;
    }
    entries.splice(lruIndex, 1);
  }
  entries.push({
    canvasUrl,
    initialUrl: openAt,
    lastUrl: openAt,
    seq: nextSeq,
  });

  return {
    entries,
    activeCanvasUrl: canvasUrl,
    lastUrlByCanvas: { ...state.lastUrlByCanvas, [canvasUrl]: openAt },
    seq: nextSeq,
  };
}

/** Hide the active canvas without unmounting or evicting any live webview. */
export function deactivateCanvas(state: CanvasPoolState): CanvasPoolState {
  if (state.activeCanvasUrl === null) return state;
  return { ...state, activeCanvasUrl: null };
}

/** Record the latest URL seen on `rawCanvasUrl` (e.g. from `did-navigate-in-page`). */
export function recordCanvasUrl(
  state: CanvasPoolState,
  rawCanvasUrl: string,
  currentUrl: string,
): CanvasPoolState {
  const canvasUrl = normalizeCanvasUrl(rawCanvasUrl);
  if (!canvasUrl) return state;
  const valid = canvasTarget(canvasUrl, currentUrl);
  if (!valid) return state;
  const prevSaved = state.lastUrlByCanvas[canvasUrl];
  const entry = state.entries.find((e) => e.canvasUrl === canvasUrl);
  if (prevSaved === valid && (!entry || entry.lastUrl === valid)) return state;

  return {
    ...state,
    entries: entry
      ? state.entries.map((e) => (e.canvasUrl === canvasUrl ? { ...e, lastUrl: valid } : e))
      : state.entries,
    lastUrlByCanvas: { ...state.lastUrlByCanvas, [canvasUrl]: valid },
  };
}

/** Explicitly close a live canvas entry (retaining `lastUrlByCanvas`). */
export function evictCanvas(state: CanvasPoolState, rawCanvasUrl: string): CanvasPoolState {
  const canvasUrl = normalizeCanvasUrl(rawCanvasUrl);
  if (!canvasUrl) return state;
  const nextEntries = state.entries.filter((e) => e.canvasUrl !== canvasUrl);
  if (nextEntries.length === state.entries.length && state.activeCanvasUrl !== canvasUrl) {
    return state;
  }
  return {
    ...state,
    entries: nextEntries,
    activeCanvasUrl: state.activeCanvasUrl === canvasUrl ? null : state.activeCanvasUrl,
  };
}
