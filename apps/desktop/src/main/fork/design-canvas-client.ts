/**
 * The single main-process module that talks to a project's design canvas.
 *
 * Security invariants:
 * - Every request is validated against `validateCanvasRequestUrl`: the project's
 *   canvas origin only, HTTPS outside localhost, and strictly allow-listed routes.
 * - Uses the dedicated `DESIGN_CANVAS_PARTITION` session's `fetch` so the
 *   person's own sign-in cookies are used without ever exposing them to the
 *   renderer or built-in browser agents.
 * - Never sends a custom `Origin` header (Electron rejects foreign/null Origin
 *   values on session.fetch and the canvas API routes require none).
 * - Uses `redirect: "manual"` so an HTTP redirect can never silently follow
 *   off-origin.
 * - Strips frame HTML immediately after extracting an element label so
 *   megabytes of markup are never cached or sent across IPC.
 */
import {
  extractElementLabelFromHtml,
  parseCanvasConflict,
  parseCanvasFrame,
  parseCanvasMe,
  parseCanvasMetaList,
  parseCanvasOverview,
  sanitizeCanvasText,
  validateCanvasRequestUrl,
  type CanvasFrameSummary,
  type CanvasMetaSummary,
  type CanvasOverviewSummary,
} from "@multica/core/design-canvas";
import type {
  CanvasApproveRequest,
  CanvasApproveResult,
  CanvasClientErrorKind,
  CanvasFrameReadResult,
  CanvasFramesResult,
  CanvasNameResult,
  CanvasSessionResult,
  CanvasThumbnailResult,
} from "../../shared/design-canvas";

export type SessionFetch = (input: string, init?: RequestInit) => Promise<Response>;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

interface CachedFrameEntry {
  summary: CanvasFrameSummary;
  elementLabels: Map<string, string | null>;
}

const FRAME_TTL_MS = 30_000;
const OVERVIEW_TTL_MS = 30_000;
const LIST_TTL_MS = 60_000;
const THUMB_TTL_MS = 60_000;
/** A whole canvas can weigh several megabytes, hence not shorter. */
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_FRAME_CACHE = 200;
const MAX_OVERVIEW_CACHE = 4;
const MAX_THUMB_CACHE = 60;
const MAX_THUMB_BYTES = 512 * 1024;
const VALID_ID = /^[A-Za-z0-9_-]{1,120}$/;

function putBounded<K, V>(map: Map<K, CacheEntry<V>>, key: K, value: V, ttlMs: number, max: number, now: number) {
  if (map.has(key)) map.delete(key);
  map.set(key, { value, expiresAt: now + ttlMs });
  while (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function getFresh<K, V>(map: Map<K, CacheEntry<V>>, key: K, now: number): V | null {
  const entry = map.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= now) {
    map.delete(key);
    return null;
  }
  return entry.value;
}

export class DesignCanvasClient {
  private readonly fetchImpl: SessionFetch;
  private readonly now: () => number;
  private readonly timeoutMs: number;

  private readonly canvasListCache = new Map<string, CacheEntry<CanvasMetaSummary[]>>();
  private readonly overviewCache = new Map<string, CacheEntry<CanvasOverviewSummary>>();
  private readonly frameCache = new Map<string, CacheEntry<CachedFrameEntry>>();
  private readonly thumbCache = new Map<string, CacheEntry<string>>();

  constructor(fetchImpl: SessionFetch, now: () => number = () => Date.now(), timeoutMs = REQUEST_TIMEOUT_MS) {
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.now = now;
  }

  clearCaches(): void {
    this.canvasListCache.clear();
    this.overviewCache.clear();
    this.frameCache.clear();
    this.thumbCache.clear();
  }

  private async request(
    canvasUrl: string,
    method: "GET" | "PUT",
    pathWithQuery: string,
    body?: unknown,
  ): Promise<
    | { ok: true; response: Response; origin: string }
    | { ok: false; kind: CanvasClientErrorKind; error?: string }
  > {
    const check = validateCanvasRequestUrl(canvasUrl, method, pathWithQuery);
    if (!check.ok) return { ok: false, kind: check.reason };

    const headers: Record<string, string> = { Accept: "application/json" };
    let serialized: string | undefined;
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      serialized = JSON.stringify(body);
    }

    let response: Response;
    try {
      response = await this.fetchImpl(check.url, {
        method,
        headers,
        body: serialized,
        redirect: "manual",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const msg = err instanceof Error ? sanitizeCanvasText(err.message, 200) : "";
      return { ok: false, kind: "offline", error: msg || undefined };
    }

    // Never follow redirects off-origin; a 3xx on an API route usually means a sign-in redirect.
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (location) {
        try {
          const target = new URL(location, check.origin);
          if (target.origin !== check.origin) {
            return { ok: false, kind: "wrong-origin" };
          }
        } catch {
          return { ok: false, kind: "wrong-origin" };
        }
      }
      return { ok: false, kind: "signed-out" };
    }

    if (response.status === 401) {
      // The next person to sign in may not be allowed what this one read.
      this.clearCaches();
      return { ok: false, kind: "signed-out" };
    }
    if (response.status === 403) return { ok: false, kind: "forbidden" };
    if (response.status === 404) return { ok: false, kind: "not-found" };

    return { ok: true, response, origin: check.origin };
  }

  async checkSession(canvasUrl: string): Promise<CanvasSessionResult> {
    const res = await this.request(canvasUrl, "GET", "/api/me");
    if (!res.ok) return res;
    if (!res.response.ok) return { ok: false, kind: "server-error" };
    try {
      const json: unknown = await res.response.json();
      const user = parseCanvasMe(json);
      if (!user) return { ok: false, kind: "signed-out" };
      return { ok: true, user };
    } catch {
      return { ok: false, kind: "server-error" };
    }
  }

  /**
   * Read the canvas title from the lightweight `/api/canvases` listing
   * (zero frame HTML, a few KB even when a canvas has 1,000 frames).
   */
  async readCanvasName(canvasUrl: string, canvasId: string, force = false): Promise<CanvasNameResult> {
    if (!VALID_ID.test(canvasId)) return { ok: false, kind: "route-not-allowed" };
    const check = validateCanvasRequestUrl(canvasUrl, "GET", "/api/canvases");
    if (!check.ok) return { ok: false, kind: check.reason };

    const now = this.now();
    if (!force) {
      const cached = getFresh(this.canvasListCache, check.origin, now);
      if (cached) {
        return { ok: true, name: cached.find((c) => c.id === canvasId)?.name ?? null };
      }
    }

    const res = await this.request(canvasUrl, "GET", "/api/canvases");
    if (!res.ok) return res;
    if (!res.response.ok) return { ok: false, kind: "server-error" };
    try {
      const list = parseCanvasMetaList(await res.response.json());
      putBounded(this.canvasListCache, res.origin, list, LIST_TTL_MS, 8, this.now());
      return { ok: true, name: list.find((c) => c.id === canvasId)?.name ?? null };
    } catch {
      return { ok: false, kind: "server-error" };
    }
  }

  /**
   * Read one frame (`GET /api/frames/:id`, ~6 KB) and cache its metadata and
   * extracted element label, discarding the HTML immediately.
   */
  async readFrame(
    canvasUrl: string,
    frameId: string,
    elementId?: string,
    force = false,
  ): Promise<CanvasFrameReadResult> {
    if (!VALID_ID.test(frameId)) return { ok: false, kind: "route-not-allowed" };
    if (elementId !== undefined && !VALID_ID.test(elementId)) {
      return { ok: false, kind: "route-not-allowed" };
    }
    const check = validateCanvasRequestUrl(canvasUrl, "GET", `/api/frames/${frameId}`);
    if (!check.ok) return { ok: false, kind: check.reason };

    const cacheKey = `${check.origin}:${frameId}`;
    const now = this.now();
    if (!force) {
      const cached = getFresh(this.frameCache, cacheKey, now);
      if (cached && (!elementId || cached.elementLabels.has(elementId))) {
        return {
          ok: true,
          frame: cached.summary,
          elementName: elementId ? (cached.elementLabels.get(elementId) ?? null) : null,
        };
      }
    }

    const res = await this.request(canvasUrl, "GET", `/api/frames/${frameId}`);
    if (!res.ok) return res;
    if (!res.response.ok) return { ok: false, kind: "server-error" };
    try {
      const parsed = parseCanvasFrame(await res.response.json());
      if (!parsed) return { ok: false, kind: "server-error" };

      const prev = getFresh(this.frameCache, cacheKey, this.now());
      const elementLabels =
        prev && prev.summary.updatedAt === parsed.summary.updatedAt
          ? new Map(prev.elementLabels)
          : new Map<string, string | null>();
      let elementName: string | null = null;
      if (elementId) {
        elementName = extractElementLabelFromHtml(parsed.html, elementId);
        elementLabels.set(elementId, elementName);
      }

      putBounded(
        this.frameCache,
        cacheKey,
        { summary: parsed.summary, elementLabels },
        FRAME_TTL_MS,
        MAX_FRAME_CACHE,
        this.now(),
      );
      return { ok: true, frame: parsed.summary, elementName };
    } catch {
      return { ok: false, kind: "server-error" };
    }
  }

  /**
   * Read the canvas's frames, status definitions, components and tokens for the Design Docs
   * view. Immediately strips all frame HTML before caching. Never called on
   * selection clicks.
   */
  async readCanvasFrames(canvasUrl: string, canvasId: string, force = false): Promise<CanvasFramesResult> {
    if (!VALID_ID.test(canvasId)) return { ok: false, kind: "route-not-allowed" };
    const check = validateCanvasRequestUrl(canvasUrl, "GET", `/api/canvases/${canvasId}`);
    if (!check.ok) return { ok: false, kind: check.reason };

    const cacheKey = `${check.origin}:${canvasId}`;
    const now = this.now();
    if (!force) {
      const cached = getFresh(this.overviewCache, cacheKey, now);
      if (cached) return { ok: true, overview: cached };
    }

    const res = await this.request(canvasUrl, "GET", `/api/canvases/${canvasId}`);
    if (!res.ok) return res;
    if (!res.response.ok) return { ok: false, kind: "server-error" };
    try {
      const overview = parseCanvasOverview(await res.response.json());
      if (!overview) return { ok: false, kind: "server-error" };
      putBounded(this.overviewCache, cacheKey, overview, OVERVIEW_TTL_MS, MAX_OVERVIEW_CACHE, this.now());
      return { ok: true, overview };
    } catch {
      return { ok: false, kind: "server-error" };
    }
  }

  /**
   * Fetch a small preview image for a frame (`/i/:id.jpg?preview`) through the
   * person's session and return a bounded data URL.
   */
  async readThumbnail(canvasUrl: string, frameId: string, force = false): Promise<CanvasThumbnailResult> {
    if (!VALID_ID.test(frameId)) return { ok: false, kind: "route-not-allowed" };
    const path = `/i/${frameId}.jpg?preview`;
    const check = validateCanvasRequestUrl(canvasUrl, "GET", path);
    if (!check.ok) return { ok: false, kind: check.reason };

    const cacheKey = `${check.origin}:${frameId}`;
    if (!force) {
      const cached = getFresh(this.thumbCache, cacheKey, this.now());
      if (cached) return { ok: true, dataUrl: cached };
    }

    let response: Response;
    try {
      response = await this.fetchImpl(check.url, {
        method: "GET",
        headers: { Accept: "image/jpeg,image/png" },
        redirect: "manual",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const msg = err instanceof Error ? sanitizeCanvasText(err.message, 200) : "";
      return { ok: false, kind: "offline", error: msg || undefined };
    }

    if (response.status >= 300 && response.status < 400) return { ok: false, kind: "signed-out" };
    if (response.status === 401) return { ok: false, kind: "signed-out" };
    if (response.status === 403) return { ok: false, kind: "forbidden" };
    if (response.status === 404) return { ok: false, kind: "not-found" };
    if (!response.ok) return { ok: false, kind: "server-error" };

    const contentType = (response.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
    if (contentType !== "image/jpeg" && contentType !== "image/png") {
      return { ok: false, kind: "server-error" };
    }
    try {
      const buf = Buffer.from(await response.arrayBuffer());
      if (buf.byteLength === 0 || buf.byteLength > MAX_THUMB_BYTES) {
        return { ok: false, kind: "server-error" };
      }
      const dataUrl = `data:${contentType};base64,${buf.toString("base64")}`;
      putBounded(this.thumbCache, cacheKey, dataUrl, THUMB_TTL_MS, MAX_THUMB_CACHE, this.now());
      return { ok: true, dataUrl };
    } catch {
      return { ok: false, kind: "server-error" };
    }
  }

  /**
   * Approve a frame with the person's session and the exact `expectedUpdatedAt`
   * revision seen. Returns `kind: "conflict"` with the server's newer frame on
   * HTTP 409 without approving anything.
   */
  async approveFrame(req: CanvasApproveRequest): Promise<CanvasApproveResult> {
    if (typeof req?.canvasUrl !== "string") return { ok: false, kind: "invalid-canvas-url" };
    if (typeof req.frameId !== "string" || !VALID_ID.test(req.frameId)) return { ok: false, kind: "route-not-allowed" };
    if (
      typeof req.expectedUpdatedAt !== "number" ||
      !Number.isInteger(req.expectedUpdatedAt) ||
      req.expectedUpdatedAt < 0
    ) {
      return { ok: false, kind: "server-error", error: "Invalid frame revision" };
    }
    if (req.statusId !== undefined && !VALID_ID.test(req.statusId)) {
      return { ok: false, kind: "server-error", error: "Invalid status id" };
    }

    const payload = req.statusId
      ? { statusId: req.statusId, expectedUpdatedAt: req.expectedUpdatedAt }
      : { status: "ready_for_dev", expectedUpdatedAt: req.expectedUpdatedAt };

    const res = await this.request(
      req.canvasUrl,
      "PUT",
      `/api/frames/${req.frameId}/approval`,
      payload,
    );
    if (!res.ok) {
      if (res.kind === "conflict") return { ok: false, kind: "busy", error: res.error };
      return { ok: false, kind: res.kind, error: res.error };
    }

    const cacheKey = `${res.origin}:${req.frameId}`;

    if (res.response.status === 409) {
      let body: unknown = null;
      try {
        body = await res.response.json();
      } catch {
        // Ignore unparseable 409 body.
      }
      const conflict = parseCanvasConflict(body);
      if (!conflict.frame) {
        this.frameCache.delete(cacheKey);
        return { ok: false, kind: "busy", error: conflict.error || undefined };
      }
      putBounded(
        this.frameCache,
        cacheKey,
        { summary: conflict.frame, elementLabels: new Map() },
        FRAME_TTL_MS,
        MAX_FRAME_CACHE,
        this.now(),
      );
      return {
        ok: false,
        kind: "conflict",
        error: conflict.error,
        currentFrame: conflict.frame,
      };
    }

    if (!res.response.ok) {
      let error = "";
      try {
        const json = (await res.response.json()) as { error?: unknown };
        error = sanitizeCanvasText(json?.error, 200);
      } catch {
        // Ignore unparseable error body.
      }
      return { ok: false, kind: "server-error", error: error || undefined };
    }

    const approved = await res.response
      .json()
      .then((body) => parseCanvasFrame(body)?.summary ?? null)
      .catch(() => null);
    // The canvas said yes but its answer cannot be read: ask the frame itself,
    // so the person is not told that nothing was approved.
    if (!approved) {
      const read = await this.readFrame(req.canvasUrl, req.frameId, undefined, true);
      const category = read.ok ? read.frame.approval?.category : undefined;
      if (!read.ok || (category !== "approved" && category !== "done")) return { ok: false, kind: "server-error" };
      this.overviewCache.clear();
      return { ok: true, frame: read.frame };
    }
    putBounded(
      this.frameCache,
      cacheKey,
      { summary: approved, elementLabels: new Map() },
      FRAME_TTL_MS,
      MAX_FRAME_CACHE,
      this.now(),
    );
    // So Design Docs picks up the new status.
    if (approved.canvasId) this.overviewCache.delete(`${res.origin}:${approved.canvasId}`);
    return { ok: true, frame: approved };
  }
}
