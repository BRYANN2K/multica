/**
 * Tracks a canvas webview's address and produces the live chat context.
 *
 * - Parses addresses with `parseCanvasLocation` (off-origin or non-canvas URLs
 *   clear the context).
 * - Immediately emits a fallback context (plain word or cached name) so typing
 *   in the chat composer is never blocked.
 * - Resolves frame / element / canvas names asynchronously via cached reads and
 *   drops any late response that belongs to an older selection.
 */
import { canvasLink, parseCanvasLocation, type CanvasLocation } from "./index";
import { sanitizeCanvasText } from "./sanitize";
import type { CanvasFrameSummary } from "./schemas";

export interface CanvasLiveContextValue {
  key: string;
  label: string;
  detail?: string;
  href: string;
}

export interface CanvasSelectionSnapshot {
  location: CanvasLocation | null;
  href: string | null;
  frame: CanvasFrameSummary | null;
  elementName: string | null;
  canvasName: string | null;
  liveContext: CanvasLiveContextValue | null;
  /** True when the last lookup reported 401 / signed-out. */
  signedOut: boolean;
}

export interface CanvasPlainLabels {
  canvas: string;
  frame: string;
  element: string;
}

export type FrameLookupResult =
  | { ok: true; frame: CanvasFrameSummary; elementName: string | null }
  | { ok: false; kind: "signed-out" | "offline" | "not-found" | "other" };

export type CanvasNameLookupResult =
  | { ok: true; name: string | null }
  | { ok: false; kind: "signed-out" | "offline" | "other" };

export interface SelectionTrackerOptions {
  canvasUrl: string;
  /** Optional resource label from the project setting. */
  fallbackCanvasName?: string | null;
  plainLabels: CanvasPlainLabels;
  /** `fresh` asks past any cache. */
  readFrame: (frameId: string, elementId?: string, fresh?: boolean) => Promise<FrameLookupResult>;
  readCanvasName: (canvasId: string) => Promise<CanvasNameLookupResult>;
  onChange: (snapshot: CanvasSelectionSnapshot) => void;
}

function locationKey(loc: CanvasLocation): string {
  return loc.elementId
    ? `${loc.canvasId}:${loc.frameId}:${loc.elementId}`
    : loc.frameId
      ? `${loc.canvasId}:${loc.frameId}`
      : loc.canvasId;
}

function buildContext(
  location: CanvasLocation,
  href: string,
  frame: CanvasFrameSummary | null,
  elementName: string | null,
  canvasName: string | null,
  fallbackCanvasName: string | null,
  plain: CanvasPlainLabels,
): CanvasLiveContextValue {
  const key = locationKey(location);
  if (location.frameId && location.elementId) {
    const cleanElement = sanitizeCanvasText(elementName, 120);
    const cleanFrame = sanitizeCanvasText(frame?.name, 120);
    return {
      key,
      label: cleanElement || cleanFrame || plain.element,
      detail: cleanElement && cleanFrame ? cleanFrame : plain.element,
      href,
    };
  }
  if (location.frameId) {
    const cleanFrame = sanitizeCanvasText(frame?.name, 120);
    return {
      key,
      label: cleanFrame || plain.frame,
      detail: cleanFrame ? plain.frame : undefined,
      href,
    };
  }
  const cleanCanvas = sanitizeCanvasText(canvasName || fallbackCanvasName, 120);
  return {
    key,
    label: cleanCanvas || plain.canvas,
    detail: cleanCanvas ? plain.canvas : undefined,
    href,
  };
}

export interface SelectionTracker {
  onUrl: (url: string) => void;
  /** Force a fresh frame lookup for the current selection (e.g. after sign-in or 409). */
  refresh: () => void;
  /** Update the current frame snapshot directly (e.g. from an approval or 409 response). */
  applyFrame: (frame: CanvasFrameSummary) => void;
  /** The canvas's label in the project settings, which may change while it lives. */
  setFallbackCanvasName: (name: string | null | undefined) => void;
  getSnapshot: () => CanvasSelectionSnapshot;
  dispose: () => void;
}

export function createSelectionTracker(options: SelectionTrackerOptions): SelectionTracker {
  let seq = 0;
  let disposed = false;
  let lastUrl: string | null = null;
  let fallbackCanvasName = options.fallbackCanvasName ?? null;
  let current: CanvasSelectionSnapshot = {
    location: null,
    href: null,
    frame: null,
    elementName: null,
    canvasName: null,
    liveContext: null,
    signedOut: false,
  };

  // In-memory name cache for instant synchronous feedback on repeat clicks.
  const frameCache = new Map<string, CanvasFrameSummary>();
  const elementCache = new Map<string, string>();
  const canvasNameCache = new Map<string, string>();

  const emit = (next: CanvasSelectionSnapshot) => {
    current = next;
    if (!disposed) options.onChange(next);
  };

  const resolveFor = (url: string, force: boolean) => {
    if (disposed) return;
    lastUrl = url;
    const location = parseCanvasLocation(url, options.canvasUrl);
    const ticket = ++seq;

    if (!location) {
      emit({
        location: null,
        href: null,
        frame: null,
        elementName: null,
        canvasName: null,
        liveContext: null,
        signedOut: false,
      });
      return;
    }

    const href = canvasLink(options.canvasUrl, location);
    if (!href) {
      emit({
        location: null,
        href: null,
        frame: null,
        elementName: null,
        canvasName: null,
        liveContext: null,
        signedOut: false,
      });
      return;
    }

    const cachedFrame = location.frameId ? (frameCache.get(location.frameId) ?? null) : null;
    const cachedElement =
      location.frameId && location.elementId
        ? (elementCache.get(`${location.frameId}:${location.elementId}`) ?? null)
        : null;
    const cachedCanvasName = canvasNameCache.get(location.canvasId) ?? null;

    // Emit immediately using cached names or plain words so typing is never blocked.
    emit({
      location,
      href,
      frame: cachedFrame,
      elementName: cachedElement,
      canvasName: cachedCanvasName,
      liveContext: buildContext(
        location,
        href,
        cachedFrame,
        cachedElement,
        cachedCanvasName,
        fallbackCanvasName,
        options.plainLabels,
      ),
      signedOut: false,
    });

    if (location.frameId) {
      const frameId = location.frameId;
      const elementId = location.elementId;
      // Always read again: a frame seen before may have been redrawn since, and
      // an approval is given on the version read here.
      void (force ? options.readFrame(frameId, elementId, true) : options.readFrame(frameId, elementId))
        .then((result) => {
          // Drop late responses belonging to an older selection.
          if (disposed || ticket !== seq) return;
          if (!result.ok) {
            if (result.kind === "signed-out") {
              emit({ ...current, signedOut: true });
            }
            return;
          }
          // An address can pair this canvas with a frame of another one.
          if (result.frame.canvasId && result.frame.canvasId !== location.canvasId) return;
          frameCache.set(frameId, result.frame);
          if (elementId && result.elementName) {
            elementCache.set(`${frameId}:${elementId}`, result.elementName);
          }
          emit({
            location,
            href,
            frame: result.frame,
            elementName: result.elementName,
            canvasName: cachedCanvasName,
            liveContext: buildContext(
              location,
              href,
              result.frame,
              result.elementName,
              cachedCanvasName,
              fallbackCanvasName,
              options.plainLabels,
            ),
            signedOut: false,
          });
        })
        .catch(() => {
          // Network or IPC rejection never throws or overwrites a newer selection.
        });
      return;
    }

    // No frame selected: resolve canvas name from lightweight list (never full canvas).
    if (!force && cachedCanvasName !== null) return;
    void options
      .readCanvasName(location.canvasId)
      .then((result) => {
        if (disposed || ticket !== seq) return;
        if (!result.ok) {
          if (result.kind === "signed-out") {
            emit({ ...current, signedOut: true });
          }
          return;
        }
        if (result.name) canvasNameCache.set(location.canvasId, result.name);
        emit({
          location,
          href,
          frame: null,
          elementName: null,
          canvasName: result.name,
          liveContext: buildContext(
            location,
            href,
            null,
            null,
            result.name,
            fallbackCanvasName,
            options.plainLabels,
          ),
          signedOut: false,
        });
      })
      .catch(() => {});
  };

  return {
    onUrl(url: string) {
      resolveFor(url, false);
    },
    refresh() {
      if (lastUrl) resolveFor(lastUrl, true);
    },
    applyFrame(frame: CanvasFrameSummary) {
      frameCache.set(frame.id, frame);
      if (current.location?.frameId === frame.id && current.href) {
        emit({
          ...current,
          frame,
          liveContext: buildContext(
            current.location,
            current.href,
            frame,
            current.elementName,
            current.canvasName,
            fallbackCanvasName,
            options.plainLabels,
          ),
          signedOut: false,
        });
      }
    },
    setFallbackCanvasName(name) {
      if ((name ?? null) === fallbackCanvasName) return;
      fallbackCanvasName = name ?? null;
      const { location, href, frame, elementName, canvasName } = current;
      if (!location || !href) return;
      emit({
        ...current,
        liveContext: buildContext(location, href, frame, elementName, canvasName, fallbackCanvasName, options.plainLabels),
      });
    },
    getSnapshot() {
      return current;
    },
    dispose() {
      disposed = true;
      seq++;
    },
  };
}
