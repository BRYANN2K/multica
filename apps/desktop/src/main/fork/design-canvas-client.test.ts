// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { DesignCanvasClient, type SessionFetch } from "./design-canvas-client";

const CANVAS = "https://canvas.example.com/c/proj_1";
const LOCAL_CANVAS = "http://localhost:4577/c/local_1";

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("DesignCanvasClient", () => {
  it("refuses non-https origins outside localhost and invalid URLs without calling fetch", async () => {
    const fetchSpy = vi.fn<SessionFetch>();
    const client = new DesignCanvasClient(fetchSpy);

    expect(await client.checkSession("http://canvas.example.com/c/proj_1")).toEqual({
      ok: false,
      kind: "insecure-origin",
    });
    expect(await client.readFrame("http://192.168.1.9/c/proj_1", "f1")).toEqual({
      ok: false,
      kind: "insecure-origin",
    });
    expect(await client.readFrame("not-a-url", "f1")).toEqual({
      ok: false,
      kind: "invalid-canvas-url",
    });
    expect(await client.readFrame(CANVAS, "../me")).toEqual({
      ok: false,
      kind: "route-not-allowed",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("allows http on localhost and never sends an Origin header", async () => {
    const fetchSpy = vi.fn<SessionFetch>(async () => jsonResponse({ id: "u1", name: "Alex" }));
    const client = new DesignCanvasClient(fetchSpy);

    const res = await client.checkSession(LOCAL_CANVAS);
    expect(res).toEqual({ ok: true, user: { id: "u1", name: "Alex" } });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe("http://localhost:4577/api/me");
    expect(init?.redirect).toBe("manual");
    const headers = (init?.headers ?? {}) as Record<string, string>;
    expect(Object.keys(headers).map((k) => k.toLowerCase())).not.toContain("origin");
  });

  it("reads and caches single frames, extracts element label, and strips HTML", async () => {
    let now = 1_000;
    const fetchSpy = vi.fn<SessionFetch>(async () =>
      jsonResponse({
        id: "f1",
        canvasId: "proj_1",
        name: "Checkout\u202E",
        width: 1440,
        height: 900,
        updatedAt: 5000,
        html: `<section><button data-doop-id="btn01" data-doop-name="Pay now">Pay</button></section>`,
      }),
    );
    const client = new DesignCanvasClient(fetchSpy, () => now);

    const first = await client.readFrame(CANVAS, "f1", "btn01");
    expect(first).toEqual({
      ok: true,
      frame: {
        id: "f1",
        canvasId: "proj_1",
        name: "Checkout",
        width: 1440,
        height: 900,
        updatedAt: 5000,
        approval: null,
      },
      elementName: "Pay now",
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Repeat call within TTL uses cache.
    now += 5_000;
    const second = await client.readFrame(CANVAS, "f1", "btn01");
    expect(second).toEqual(first);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("reads canvas name from lightweight /api/canvases list without fetching full canvas", async () => {
    const fetchSpy = vi.fn<SessionFetch>(async () =>
      jsonResponse([{ id: "proj_1", name: "Main Workspace", updatedAt: 10, frameCount: 1000 }]),
    );
    const client = new DesignCanvasClient(fetchSpy);

    const res = await client.readCanvasName(CANVAS, "proj_1");
    expect(res).toEqual({ ok: true, name: "Main Workspace" });
    expect(fetchSpy).toHaveBeenCalledWith("https://canvas.example.com/api/canvases", expect.any(Object));
  });

  it("reports signed-out on 401 and wrong-origin on cross-origin redirect", async () => {
    const fetchSpy = vi
      .fn<SessionFetch>()
      .mockResolvedValueOnce(jsonResponse({ error: "unauthorized" }, 401))
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "https://evil.example.com/login" } }));
    const client = new DesignCanvasClient(fetchSpy);

    expect(await client.checkSession(CANVAS)).toEqual({ ok: false, kind: "signed-out" });
    expect(await client.checkSession(CANVAS)).toEqual({ ok: false, kind: "wrong-origin" });
  });

  it("reports offline when session fetch throws", async () => {
    const fetchSpy = vi.fn<SessionFetch>(async () => {
      throw new Error("net::ERR_INTERNET_DISCONNECTED");
    });
    const client = new DesignCanvasClient(fetchSpy);

    expect(await client.readFrame(CANVAS, "f1")).toEqual({
      ok: false,
      kind: "offline",
      error: "net::ERR_INTERNET_DISCONNECTED",
    });
  });

  it("approves with exact expectedUpdatedAt and handles 409 stale version conflict", async () => {
    const fetchSpy = vi
      .fn<SessionFetch>()
      .mockResolvedValueOnce(
        jsonResponse(
          {
            error: "The frame changed while you were editing.",
            frame: { id: "f1", canvasId: "proj_1", name: "Screen v2", updatedAt: 9002 },
          },
          409,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          id: "f1",
          canvasId: "proj_1",
          name: "Screen v2",
          updatedAt: 9010,
          approval: {
            status: "ready_for_dev",
            statusId: "approved",
            category: "approved",
            approvedAt: 9010,
            approvedFrameUpdatedAt: 9002,
          },
        }),
      );
    const client = new DesignCanvasClient(fetchSpy);

    // First attempt with stale expectedUpdatedAt returns 409 + fresh frame.
    const conflict = await client.approveFrame({
      canvasUrl: CANVAS,
      frameId: "f1",
      expectedUpdatedAt: 9000,
    });
    expect(conflict).toEqual({
      ok: false,
      kind: "conflict",
      error: "The frame changed while you were editing.",
      currentFrame: {
        id: "f1",
        canvasId: "proj_1",
        name: "Screen v2",
        width: 0,
        height: 0,
        updatedAt: 9002,
        approval: null,
      },
    });

    // Retry with the updated revision succeeds.
    const approved = await client.approveFrame({
      canvasUrl: CANVAS,
      frameId: "f1",
      expectedUpdatedAt: 9002,
      statusId: "approved",
    });
    expect(approved.ok).toBe(true);
    if (approved.ok) {
      expect(approved.frame.updatedAt).toBe(9010);
      expect(approved.frame.approval?.category).toBe("approved");
    }
    const [, secondInit] = fetchSpy.mock.calls[1]!;
    expect(secondInit?.method).toBe("PUT");
    expect(JSON.parse(String(secondInit?.body))).toEqual({
      statusId: "approved",
      expectedUpdatedAt: 9002,
    });
  });

  it("fetches frame thumbnail as bounded data URL and caches it", async () => {
    const bytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]);
    const fetchSpy = vi.fn<SessionFetch>(
      async () => new Response(bytes, { status: 200, headers: { "content-type": "image/jpeg" } }),
    );
    const client = new DesignCanvasClient(fetchSpy);

    const first = await client.readThumbnail(CANVAS, "f1");
    expect(first).toEqual({
      ok: true,
      dataUrl: `data:image/jpeg;base64,${Buffer.from(bytes).toString("base64")}`,
    });
    const second = await client.readThumbnail(CANVAS, "f1");
    expect(second).toEqual(first);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("gives up on a canvas that never answers instead of leaving the person waiting", async () => {
    const signals: (AbortSignal | null | undefined)[] = [];
    const client = new DesignCanvasClient(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          signals.push(init?.signal);
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
      () => 0,
      5,
    );
    expect(await client.approveFrame({ canvasUrl: CANVAS, frameId: "f1", expectedUpdatedAt: 1 })).toMatchObject({
      ok: false,
      kind: "offline",
    });
    expect(await client.readThumbnail(CANVAS, "f1")).toMatchObject({ ok: false, kind: "offline" });
    expect(signals.every((signal) => signal?.aborted)).toBe(true);
  });

  it.each([null, undefined, {}, { canvasUrl: 4, frameId: "f1", expectedUpdatedAt: 1 }, { canvasUrl: CANVAS, frameId: {}, expectedUpdatedAt: 1 }])(
    "answers a malformed approval request without asking the canvas: %j",
    async (request) => {
      const fetchSpy = vi.fn<SessionFetch>();
      const result = await new DesignCanvasClient(fetchSpy).approveFrame(request as never);
      expect(result.ok).toBe(false);
      expect(fetchSpy).not.toHaveBeenCalled();
    },
  );

  it("does not call a refusal without a newer frame a changed version", async () => {
    const client = new DesignCanvasClient(async () =>
      jsonResponse({ error: "Wait for the design to finish before changing its status" }, 409),
    );
    expect(await client.approveFrame({ canvasUrl: CANVAS, frameId: "f1", expectedUpdatedAt: 1 })).toEqual({
      ok: false,
      kind: "busy",
      error: "Wait for the design to finish before changing its status",
    });
  });

  it("checks the frame when an accepted approval comes back unreadable", async () => {
    const approved = { id: "f1", canvasId: "proj_1", updatedAt: 1, approval: { status: "ready_for_dev", category: "approved" } };
    const client = new DesignCanvasClient(async (_url, init) =>
      init?.method === "PUT" ? new Response("<html>", { status: 200 }) : jsonResponse(approved),
    );
    expect(await client.approveFrame({ canvasUrl: CANVAS, frameId: "f1", expectedUpdatedAt: 1 })).toMatchObject({
      ok: true,
      frame: { id: "f1" },
    });
  });

  it("forgets what one person could read once they sign out of the canvas", async () => {
    let signedIn = true;
    const client = new DesignCanvasClient(async () =>
      signedIn ? jsonResponse({ id: "f1", canvasId: "proj_1", name: "Private", updatedAt: 1 }) : jsonResponse({}, 401),
    );
    expect(await client.readFrame(CANVAS, "f1")).toMatchObject({ ok: true });
    signedIn = false;
    await client.checkSession(CANVAS);
    expect(await client.readFrame(CANVAS, "f1")).toMatchObject({ ok: false, kind: "signed-out" });
  });

  it("keeps the components and tokens of a canvas, and which frames use them, without their code", async () => {
    const client = new DesignCanvasClient(async () =>
      jsonResponse({
        id: "proj_1",
        name: "Shop",
        frames: [
          { id: "f1", name: "Basket", html: '<div data-doop-instance="c_1"></div><b data-doop-component=\'c_2\'></b><i data-doop-component-css="c_9">' },
        ],
        components: [
          { id: "c_1", name: "Tile\u202e", createdAt: 5, updatedAt: 9, template: "<b>", css: "x", source: { canvasId: "lib" } },
          { name: "no id" },
        ],
        tokens: [{ name: "--ink", type: "color", value: "#123456", updatedAt: 7 }, 3],
      }),
    );
    const result = await client.readCanvasFrames(CANVAS, "proj_1");
    expect(result).toMatchObject({
      ok: true,
      overview: {
        frames: [{ id: "f1", componentIds: ["c_1", "c_2"] }],
        components: [{ id: "c_1", name: "Tile", createdAt: 5, updatedAt: 9, imported: true }],
        tokens: [{ name: "--ink", type: "color", updatedAt: 7 }],
      },
    });
    expect(JSON.stringify(result)).not.toMatch(/template|#123456/);
  });
});
