// Ephemeral Zustand store managing the desktop app's persistent pool of live
// design canvas webviews (at most 2 live, LRU eviction preserving last URL).

import { create } from "zustand";
import {
  activateCanvas,
  canvasTarget,
  deactivateCanvas,
  evictCanvas,
  normalizeCanvasUrl,
  recordCanvasUrl,
  createCanvasPoolState,
  type CanvasFrameSummary,
  type CanvasPoolState,
  type CanvasSelectionSnapshot,
  type SelectionTracker,
} from "@multica/core/design-canvas";
import type { DesignCanvasSurfaceState } from "@multica/views/platform";
import type { Webview } from "../browser/webview";

export interface CanvasSlotRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CanvasSlotBinding {
  canvasUrl: string;
  issueId: string;
  fallbackCanvasName?: string | null;
  onSelectionChange?: (selection: CanvasSelectionSnapshot) => void;
  onSurfaceStateChange?: (state: DesignCanvasSurfaceState) => void;
  onFocusOut?: () => void;
}

const DEFAULT_SURFACE_STATE = (url: string): DesignCanvasSurfaceState => ({
  url,
  loading: true,
  canGoBack: false,
  canGoForward: false,
  error: null,
});

// Live DOM webview elements and selection trackers stay outside Zustand state.
const webviewMap = new Map<string, Webview>();
const trackerMap = new Map<string, SelectionTracker>();

export function registerCanvasWebview(canvasUrl: string, webview: Webview | null): void {
  if (webview) webviewMap.set(canvasUrl, webview);
  else webviewMap.delete(canvasUrl);
}

export function getCanvasWebview(canvasUrl: string): Webview | null {
  return webviewMap.get(canvasUrl) ?? null;
}

export function registerCanvasTracker(canvasUrl: string, tracker: SelectionTracker | null): void {
  if (tracker) trackerMap.set(canvasUrl, tracker);
  else trackerMap.delete(canvasUrl);
}

export function getCanvasTracker(canvasUrl: string): SelectionTracker | null {
  return trackerMap.get(canvasUrl) ?? null;
}

interface DesignCanvasPoolStoreState {
  pool: CanvasPoolState;
  slotRect: CanvasSlotRect | null;
  binding: CanvasSlotBinding | null;
  surfaceStates: Record<string, DesignCanvasSurfaceState>;
  selections: Record<string, CanvasSelectionSnapshot>;

  mountSlot: (binding: CanvasSlotBinding, targetUrl?: string) => void;
  unmountSlot: (canvasUrl: string, issueId: string) => void;
  setSlotRect: (rect: CanvasSlotRect | null) => void;
  recordUrl: (canvasUrl: string, currentUrl: string) => void;
  updateSurfaceState: (canvasUrl: string, patch: Partial<DesignCanvasSurfaceState>) => void;
  updateSelection: (canvasUrl: string, selection: CanvasSelectionSnapshot) => void;
  applyFrameUpdate: (canvasUrl: string, frame: CanvasFrameSummary) => void;
  evict: (canvasUrl: string) => void;
  reset: () => void;
}

function sameRect(a: CanvasSlotRect | null, b: CanvasSlotRect | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;
}

export const useDesignCanvasPoolStore = create<DesignCanvasPoolStoreState>((set, get) => ({
  pool: createCanvasPoolState(),
  slotRect: null,
  binding: null,
  surfaceStates: {},
  selections: {},

  mountSlot(binding, targetUrl) {
    const normalized = normalizeCanvasUrl(binding.canvasUrl);
    if (!normalized) return;
    const nextBinding: CanvasSlotBinding = { ...binding, canvasUrl: normalized };
    const prevPool = get().pool;
    const wasLive = prevPool.entries.some((e) => e.canvasUrl === normalized);
    const nextPool = activateCanvas(prevPool, normalized, { targetUrl });
    const entry = nextPool.entries.find((e) => e.canvasUrl === normalized);
    // Nothing stays of an evicted canvas but its address: it loads afresh when it comes back.
    const live = new Set(nextPool.entries.filter((e) => prevPool.entries.some((p) => p.canvasUrl === e.canvasUrl)).map((e) => e.canvasUrl));
    const keepLive = <T,>(all: Record<string, T>): Record<string, T> =>
      Object.fromEntries(Object.entries(all).filter(([url]) => live.has(url)));
    const existingState = keepLive(get().surfaceStates)[normalized];
    const nextSurfaceState = existingState ?? DEFAULT_SURFACE_STATE(entry?.initialUrl ?? normalized);

    set((state) => ({
      pool: nextPool,
      binding: nextBinding,
      surfaceStates: { ...keepLive(state.surfaceStates), [normalized]: nextSurfaceState },
      selections: keepLive(state.selections),
    }));

    // If an already-live canvas was asked to jump to a specific target URL (e.g. a frame), navigate in place.
    const target = canvasTarget(normalized, targetUrl);
    if (wasLive && target) {
      const view = webviewMap.get(normalized);
      if (view) {
        try {
          if (view.getURL() !== target) void view.loadURL(target).catch(() => {});
        } catch {
          // Webview not ready yet; initial load handles it.
        }
      }
    }

    nextBinding.onSurfaceStateChange?.(nextSurfaceState);
    const existingSelection = get().selections[normalized];
    if (existingSelection) {
      nextBinding.onSelectionChange?.(existingSelection);
    }
  },

  unmountSlot(canvasUrl, issueId) {
    const normalized = normalizeCanvasUrl(canvasUrl);
    const current = get().binding;
    if (!current || (normalized && current.canvasUrl !== normalized) || current.issueId !== issueId) {
      return;
    }
    set((state) => ({
      pool: deactivateCanvas(state.pool),
      binding: null,
      slotRect: null,
    }));
  },

  setSlotRect(rect) {
    if (sameRect(get().slotRect, rect)) return;
    set({ slotRect: rect });
  },

  recordUrl(canvasUrl, currentUrl) {
    set((state) => ({
      pool: recordCanvasUrl(state.pool, canvasUrl, currentUrl),
    }));
  },

  updateSurfaceState(canvasUrl, patch) {
    const normalized = normalizeCanvasUrl(canvasUrl) ?? canvasUrl;
    const prev = get().surfaceStates[normalized] ?? DEFAULT_SURFACE_STATE(normalized);
    const next: DesignCanvasSurfaceState = { ...prev, ...patch };
    set((state) => ({
      surfaceStates: { ...state.surfaceStates, [normalized]: next },
    }));
    const binding = get().binding;
    if (binding?.canvasUrl === normalized) {
      binding.onSurfaceStateChange?.(next);
    }
  },

  updateSelection(canvasUrl, selection) {
    const normalized = normalizeCanvasUrl(canvasUrl) ?? canvasUrl;
    set((state) => ({
      selections: { ...state.selections, [normalized]: selection },
    }));
    const binding = get().binding;
    if (binding?.canvasUrl === normalized) {
      binding.onSelectionChange?.(selection);
    }
  },

  applyFrameUpdate(canvasUrl, frame) {
    const normalized = normalizeCanvasUrl(canvasUrl) ?? canvasUrl;
    trackerMap.get(normalized)?.applyFrame(frame);
  },

  evict(canvasUrl) {
    const normalized = normalizeCanvasUrl(canvasUrl) ?? canvasUrl;
    webviewMap.delete(normalized);
    trackerMap.get(normalized)?.dispose();
    trackerMap.delete(normalized);
    set((state) => ({
      pool: evictCanvas(state.pool, normalized),
    }));
  },

  reset() {
    for (const tracker of trackerMap.values()) tracker.dispose();
    webviewMap.clear();
    trackerMap.clear();
    set({
      pool: createCanvasPoolState(),
      slotRect: null,
      binding: null,
      surfaceStates: {},
      selections: {},
    });
  },
}));
