// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  MAX_LIVE_CANVASES,
  activateCanvas,
  canvasOriginOf,
  createCanvasPoolState,
  createSelectionTracker,
  deactivateCanvas,
  extractElementLabelFromHtml,
  extractTaskFrameRefs,
  isAllowedCanvasOrigin,
  isCanvasAllowlistedRoute,
  matchBriefStatesForFrame,
  parseBriefExpectedStates,
  parseCanvasConflict,
  parseCanvasFrame,
  parseCanvasOverview,
  recordCanvasUrl,
  resolveFrameStatus,
  sanitizeCanvasText,
  validateCanvasRequestUrl,
  type CanvasFrameSummary,
  type CanvasSelectionSnapshot,
  type FrameLookupResult,
} from "./index";

const HTTPS_CANVAS = "https://canvas.example.com/c/alpha_1";
const LOCAL_CANVAS = "http://localhost:4577/c/local_1";

describe("origin and route allow-list", () => {
  it("allows https anywhere and http only on loopback hosts", () => {
    expect(isAllowedCanvasOrigin("https://canvas.example.com/c/a")).toBe(true);
    expect(isAllowedCanvasOrigin("http://localhost:4577/c/a")).toBe(true);
    expect(isAllowedCanvasOrigin("http://127.0.0.1:4577/c/a")).toBe(true);
    expect(isAllowedCanvasOrigin("http://[::1]:4577/c/a")).toBe(true);

    expect(isAllowedCanvasOrigin("http://canvas.example.com/c/a")).toBe(false);
    expect(isAllowedCanvasOrigin("http://192.168.1.5:4577/c/a")).toBe(false);
    expect(isAllowedCanvasOrigin("file:///etc/passwd")).toBe(false);
    expect(isAllowedCanvasOrigin("javascript:alert(1)")).toBe(false);
    expect(isAllowedCanvasOrigin("https://user:pass@canvas.example.com/c/a")).toBe(false);
    expect(canvasOriginOf("http://canvas.example.com/c/a")).toBeNull();
    expect(canvasOriginOf(LOCAL_CANVAS)).toBe("http://localhost:4577");
  });

  it("allows only the exact canvas API routes and rejects traversal or other methods", () => {
    expect(isCanvasAllowlistedRoute("GET", "/api/me")).toBe(true);
    expect(isCanvasAllowlistedRoute("GET", "/api/canvases")).toBe(true);
    expect(isCanvasAllowlistedRoute("GET", "/api/canvases/alpha_1")).toBe(true);
    expect(isCanvasAllowlistedRoute("GET", "/api/frames/fr-1")).toBe(true);
    expect(isCanvasAllowlistedRoute("PUT", "/api/frames/fr-1/approval")).toBe(true);
    expect(isCanvasAllowlistedRoute("GET", "/i/fr-1.jpg")).toBe(true);
    expect(isCanvasAllowlistedRoute("GET", "/i/fr-1.png")).toBe(true);

    expect(isCanvasAllowlistedRoute("DELETE", "/api/frames/fr-1")).toBe(false);
    expect(isCanvasAllowlistedRoute("POST", "/api/frames/fr-1/approval")).toBe(false);
    expect(isCanvasAllowlistedRoute("POST", "/api/auth/sign-out")).toBe(false);
    expect(isCanvasAllowlistedRoute("GET", "/api/frames/../me")).toBe(false);
    expect(isCanvasAllowlistedRoute("GET", "/api/frames/%2e%2e/me")).toBe(false);
    expect(isCanvasAllowlistedRoute("GET", "/i/fr-1.svg")).toBe(false);
  });

  it("validates requests against project canvas origin and scheme", () => {
    expect(validateCanvasRequestUrl(HTTPS_CANVAS, "GET", "/api/frames/f1")).toEqual({
      ok: true,
      url: "https://canvas.example.com/api/frames/f1",
      origin: "https://canvas.example.com",
    });
    expect(validateCanvasRequestUrl("http://canvas.example.com/c/a", "GET", "/api/me")).toEqual({
      ok: false,
      reason: "insecure-origin",
    });
    expect(validateCanvasRequestUrl(HTTPS_CANVAS, "GET", "https://other.example.com/api/me")).toEqual({
      ok: false,
      reason: "wrong-origin",
    });
    expect(validateCanvasRequestUrl(HTTPS_CANVAS, "GET", "//other.example.com/api/me")).toEqual({
      ok: false,
      reason: "wrong-origin",
    });
    expect(validateCanvasRequestUrl(HTTPS_CANVAS, "DELETE", "/api/frames/f1")).toEqual({
      ok: false,
      reason: "route-not-allowed",
    });
  });
});

describe("foreign text sanitization", () => {
  it("strips control chars and bidi overrides and clamps long labels", () => {
    expect(sanitizeCanvasText("  Hello\u202E\n\tWorld\u0007  ")).toBe("Hello World");
    const long = "a".repeat(200);
    const cleaned = sanitizeCanvasText(long, 20);
    expect(cleaned.length).toBeLessThanOrEqual(20);
    expect(cleaned.endsWith("…")).toBe(true);
  });

  it("extracts element labels from frame HTML safely", () => {
    const html = `
      <div>
        <button data-doop-id="el0001" data-doop-name="Primary CTA">Ignored</button>
        <input data-doop-id="el0002" aria-label="Search &amp; filter" />
        <p data-doop-id="el0003"><script>alert(1)</script><span>Total due</span></p>
      </div>
    `;
    expect(extractElementLabelFromHtml(html, "el0001")).toBe("Primary CTA");
    expect(extractElementLabelFromHtml(html, "el0002")).toBe("Search & filter");
    expect(extractElementLabelFromHtml(html, "el0003")).toBe("Total due");
    expect(extractElementLabelFromHtml(html, "missing")).toBeNull();
  });
});

describe("LRU canvas pool", () => {
  const A = "https://canvas.example.com/c/one";
  const B = "https://canvas.example.com/c/two";
  const C = "https://canvas.example.com/c/three";

  it("keeps at most 2 canvases alive, evicts LRU on a 3rd, and restores last address on return", () => {
    expect(MAX_LIVE_CANVASES).toBe(2);
    let pool = createCanvasPoolState();
    pool = activateCanvas(pool, A);
    pool = recordCanvasUrl(pool, A, `${A}?frame=f1&element=e9`);

    // Hiding keeps A mounted without changing its initial URL.
    pool = deactivateCanvas(pool);
    expect(pool.activeCanvasUrl).toBeNull();
    expect(pool.entries.map((e) => e.canvasUrl)).toEqual([A]);

    // Opening B keeps both A and B live.
    pool = activateCanvas(pool, B);
    pool = recordCanvasUrl(pool, B, `${B}?frame=b2`);
    expect(pool.entries.map((e) => e.canvasUrl)).toEqual([A, B]);

    // Opening C evicts A (LRU), keeping B and C live.
    pool = activateCanvas(pool, C);
    expect(pool.entries.map((e) => e.canvasUrl)).toEqual([B, C]);
    expect(pool.lastUrlByCanvas[A]).toBe(`${A}?frame=f1&element=e9`);

    // Returning to A evicts B (now LRU) and opens A at its remembered last URL.
    pool = activateCanvas(pool, A);
    expect(pool.entries.map((e) => e.canvasUrl)).toEqual([C, A]);
    const restoredA = pool.entries.find((e) => e.canvasUrl === A);
    expect(restoredA?.initialUrl).toBe(`${A}?frame=f1&element=e9`);
    expect(restoredA?.lastUrl).toBe(`${A}?frame=f1&element=e9`);
  });

  it("ignores insecure origins and off-origin recorded URLs", () => {
    let pool = createCanvasPoolState();
    pool = activateCanvas(pool, "http://untrusted.example.com/c/bad");
    expect(pool.entries).toHaveLength(0);

    pool = activateCanvas(pool, A);
    pool = recordCanvasUrl(pool, A, "https://evil.example.com/c/one?frame=f1");
    expect(pool.lastUrlByCanvas[A]).toBe(A);
  });
});

describe("selection tracker (in-order and out-of-order)", () => {
  const plainLabels = { canvas: "Canvas", frame: "Frame", element: "Element" };

  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  }

  const makeFrame = (id: string, name: string): CanvasFrameSummary => ({
    id,
    canvasId: "alpha_1",
    name,
    width: 1440,
    height: 900,
    updatedAt: 1000,
    approval: null,
  });

  it("updates live context in order, names a known frame at once while reading it again, and clears off-origin", async () => {
    const snapshots: CanvasSelectionSnapshot[] = [];
    const readFrame = vi.fn(async (frameId: string, elementId?: string): Promise<FrameLookupResult> => ({
      ok: true,
      frame: makeFrame(frameId, `Screen ${frameId}`),
      elementName: elementId ? `Button ${elementId}` : null,
    }));
    const readCanvasName = vi.fn(async () => ({ ok: true as const, name: "Catalog Canvas" }));

    const tracker = createSelectionTracker({
      canvasUrl: HTTPS_CANVAS,
      plainLabels,
      readFrame,
      readCanvasName,
      onChange: (snap) => snapshots.push(snap),
    });

    // Initial load without selection -> canvas itself.
    tracker.onUrl(HTTPS_CANVAS);
    expect(tracker.getSnapshot().liveContext).toEqual({
      key: "alpha_1",
      label: "Canvas",
      detail: undefined,
      href: HTTPS_CANVAS,
    });
    await vi.waitFor(() => expect(tracker.getSnapshot().liveContext?.label).toBe("Catalog Canvas"));

    // Select a frame -> immediate plain fallback, then frame name.
    tracker.onUrl(`${HTTPS_CANVAS}?frame=f1`);
    expect(tracker.getSnapshot().liveContext?.label).toBe("Frame");
    await vi.waitFor(() => expect(tracker.getSnapshot().liveContext?.label).toBe("Screen f1"));

    // Select an element in the same frame.
    tracker.onUrl(`${HTTPS_CANVAS}?frame=f1&element=e1`);
    await vi.waitFor(() =>
      expect(tracker.getSnapshot().liveContext).toEqual({
        key: "alpha_1:f1:e1",
        label: "Button e1",
        detail: "Screen f1",
        href: `${HTTPS_CANVAS}?frame=f1&element=e1`,
      }),
    );

    // Repeat selection of cached frame hits cache without another IPC fetch.
    const callsBefore = readFrame.mock.calls.length;
    tracker.onUrl(`${HTTPS_CANVAS}?frame=f1`);
    expect(tracker.getSnapshot().liveContext?.label).toBe("Screen f1");
    expect(readFrame.mock.calls.length).toBe(callsBefore + 1);

    // Off-origin URL clears live context.
    tracker.onUrl("https://other.example.com/c/alpha_1?frame=f1");
    expect(tracker.getSnapshot().liveContext).toBeNull();
  });

  it("drops a late answer for an older selection", async () => {
    const first = deferred<FrameLookupResult>();
    const second = deferred<FrameLookupResult>();
    const readFrame = vi.fn((frameId: string) => (frameId === "f1" ? first.promise : second.promise));
    const readCanvasName = vi.fn(async () => ({ ok: true as const, name: null }));

    const tracker = createSelectionTracker({
      canvasUrl: HTTPS_CANVAS,
      plainLabels,
      readFrame,
      readCanvasName,
      onChange: () => {},
    });

    tracker.onUrl(`${HTTPS_CANVAS}?frame=f1`);
    tracker.onUrl(`${HTTPS_CANVAS}?frame=f2`);

    // Second selection resolves first.
    second.resolve({ ok: true, frame: makeFrame("f2", "Newer Screen"), elementName: null });
    await vi.waitFor(() => expect(tracker.getSnapshot().liveContext?.label).toBe("Newer Screen"));

    // Older selection resolves late -> must be dropped!
    first.resolve({ ok: true, frame: makeFrame("f1", "Stale Screen"), elementName: null });
    await Promise.resolve();
    await Promise.resolve();

    expect(tracker.getSnapshot().location?.frameId).toBe("f2");
    expect(tracker.getSnapshot().liveContext?.label).toBe("Newer Screen");
    expect(tracker.getSnapshot().frame?.id).toBe("f2");
  });
});

describe("lenient schemas and brief state parsing", () => {
  it("strips frame HTML from canvas overview and tolerates unknown status categories", () => {
    const overview = parseCanvasOverview({
      id: "c1",
      name: "Atelier \u202E",
      role: "edit",
      frames: [
        { id: "f1", name: "Karta 1", html: "<div>huge</div>", updatedAt: 42, approval: { status: "ready_for_dev", statusId: "ok", category: "future_cat" } },
      ],
      frameStatuses: [
        { id: "ok", name: "Klart", category: "approved" },
        { id: "weird", name: "Future", category: "mystery" },
      ],
    });
    expect(overview?.name).toBe("Atelier");
    expect(overview?.frames[0]).not.toHaveProperty("html");
    const status = resolveFrameStatus(overview?.frames[0]?.approval, overview?.frameStatuses ?? []);
    expect(status).toEqual({ id: "ok", name: "Klart", category: "approved" });

    const single = parseCanvasFrame({ id: "f2", name: "Vue", updatedAt: 99, openCommentCount: 3 });
    expect(single?.summary.noteCount).toBe(3);

    const conflict = parseCanvasConflict({ error: "Frame changed", frame: { id: "f2", name: "Vue v2", updatedAt: 105 } });
    expect(conflict.error).toBe("Frame changed");
    expect(conflict.frame?.updatedAt).toBe(105);
  });

  it("extracts task frame links and brief expected states only when written", () => {
    const description = [
      "Goal: review the catalog screens.",
      `- **K1 · Catalog**: Default, Empty, Loading, Offline`,
      `- **AC-1**: Must load fast, stay clear.`,
      `See ${HTTPS_CANVAS}?frame=fr_a and https://other.example.com/c/x?frame=fr_bad`,
    ].join("\n");

    expect(extractTaskFrameRefs([description, `Also ${HTTPS_CANVAS}?frame=fr_b&element=e1`], HTTPS_CANVAS)).toEqual([
      "fr_a",
      "fr_b",
    ]);

    const expectations = parseBriefExpectedStates(description);
    expect(expectations).toEqual([{ screen: "K1 · Catalog", states: ["Default", "Empty", "Loading", "Offline"] }]);
    expect(parseBriefExpectedStates("No screen states listed here.")).toEqual([]);

    const matched = matchBriefStatesForFrame(
      "K1 · Catalog",
      expectations,
      ["K1 · Catalog", "K1 · Catalog Empty", "K1 · Catalog Loading"],
    );
    expect(matched).toEqual([
      { state: "Default", present: true },
      { state: "Empty", present: true },
      { state: "Loading", present: true },
      { state: "Offline", present: false },
    ]);
  });
});
