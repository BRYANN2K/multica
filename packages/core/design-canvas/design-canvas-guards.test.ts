// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  activateCanvas,
  createCanvasPoolState,
  createSelectionTracker,
  matchBriefStatesForFrame,
  recordCanvasUrl,
  sanitizeCanvasText,
  type CanvasFrameSummary,
  type CanvasSelectionSnapshot,
  type FrameLookupResult,
} from "./index";

const CANVAS = "https://canvas.example.com/c/alpha_1";

const frame = (patch: Partial<CanvasFrameSummary> = {}): CanvasFrameSummary => ({
  id: "fr_1",
  canvasId: "alpha_1",
  name: "Basket",
  width: 10,
  height: 10,
  updatedAt: 100,
  approval: null,
  ...patch,
});

const PLAIN = { canvas: "Canvas", frame: "Frame", element: "Element" };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("foreign text", () => {
  it("drops characters nobody can see, which could carry a hidden instruction to an agent", () => {
    const tags = [..."ignore"].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join("");
    expect(sanitizeCanvasText(`Bas\u200bket\u2060\ufeff${tags}`)).toBe("Basket");
    expect(sanitizeCanvasText("a\u061cb\u034fc\ufff9d\u{e0101}")).toBe("abcd");
    expect(sanitizeCanvasText(`x${"\u200c\u200d".repeat(20)}y`)).toBe("xy");
  });

  it("keeps the joiners that emoji and some scripts need", () => {
    expect(sanitizeCanvasText("👩‍💻 ❤️ می‌خواهم")).toBe("👩‍💻 ❤️ می‌خواهم");
  });

  it("never cuts a character in half", () => {
    const cut = sanitizeCanvasText("🧺".repeat(20), 10);
    expect(cut.isWellFormed()).toBe(true);
    expect(cut.endsWith("…")).toBe(true);
  });
});

describe("states of the request", () => {
  const states = (screen: string, listed: string[], names: string[]) =>
    matchBriefStatesForFrame(names[0]!, [{ screen, states: listed }], names)
      .filter((s) => s.present)
      .map((s) => s.state);

  it("reads names written in any script", () => {
    expect(states("注文一覧", ["通常", "空", "エラー"], ["注文一覧 · 通常", "注文一覧 · エラー"])).toEqual(["通常", "エラー"]);
    expect(states("Заказы", ["Обычный", "Пусто"], ["Заказы · Пусто"])).toEqual(["Пусто"]);
  });

  it("does not take a part of a word for a state", () => {
    expect(states("Player", ["Default", "Vide"], ["Player", "Player · Video"])).toEqual(["Default"]);
  });

  it("does not claim the first state when every drawn frame is another state", () => {
    expect(states("Basket", ["Filled", "Empty"], ["Basket · Empty"])).toEqual(["Empty"]);
  });
});

describe("selection tracker", () => {
  const track = (readFrame: (id: string, el?: string, force?: boolean) => Promise<FrameLookupResult>) => {
    const seen: CanvasSelectionSnapshot[] = [];
    const tracker = createSelectionTracker({
      canvasUrl: CANVAS,
      plainLabels: PLAIN,
      readFrame,
      readCanvasName: async () => ({ ok: true, name: null }),
      onChange: (s) => seen.push(s),
    });
    return { tracker, last: () => seen.at(-1)! };
  };

  it("reads a frame again when the person comes back to it", async () => {
    const readFrame = vi
      .fn<(id: string) => Promise<FrameLookupResult>>()
      .mockResolvedValueOnce({ ok: true, frame: frame(), elementName: null })
      .mockResolvedValueOnce({ ok: true, frame: frame({ id: "fr_2" }), elementName: null })
      .mockResolvedValueOnce({ ok: true, frame: frame({ updatedAt: 900 }), elementName: null });
    const { tracker, last } = track(readFrame);
    tracker.onUrl(`${CANVAS}?frame=fr_1`);
    await settle();
    tracker.onUrl(`${CANVAS}?frame=fr_2`);
    await settle();
    tracker.onUrl(`${CANVAS}?frame=fr_1`);
    expect(last().frame?.updatedAt).toBe(100);
    await settle();
    expect(last().frame?.updatedAt).toBe(900);
  });

  it("asks past any cache when told to refresh", async () => {
    const readFrame = vi.fn(async (): Promise<FrameLookupResult> => ({ ok: true, frame: frame(), elementName: null }));
    const { tracker } = track(readFrame);
    tracker.onUrl(`${CANVAS}?frame=fr_1`);
    await settle();
    tracker.refresh();
    expect(readFrame).toHaveBeenLastCalledWith("fr_1", undefined, true);
  });

  it("changes the canvas's setting label without losing what is selected", async () => {
    const { tracker, last } = track(async () => ({ ok: true, frame: frame(), elementName: null }));
    tracker.onUrl(CANVAS);
    await settle();
    tracker.setFallbackCanvasName("Shop screens");
    expect(last().liveContext?.label).toBe("Shop screens");
    expect(last().location?.canvasId).toBe("alpha_1");
  });

  it("does not take a frame that belongs to another canvas", async () => {
    const { tracker, last } = track(async () => ({ ok: true, frame: frame({ canvasId: "other_9" }), elementName: null }));
    tracker.onUrl(`${CANVAS}?frame=fr_1`);
    await settle();
    expect(last().frame).toBeNull();
  });
});

describe("remembered address", () => {
  it("keeps the last place on the canvas, not a sign-in page or another canvas", () => {
    let pool = activateCanvas(createCanvasPoolState(), CANVAS);
    pool = recordCanvasUrl(pool, CANVAS, `${CANVAS}?frame=fr_1`);
    pool = recordCanvasUrl(pool, CANVAS, "https://canvas.example.com/signin");
    pool = recordCanvasUrl(pool, CANVAS, "https://canvas.example.com/c/beta_2?frame=x");
    expect(pool.lastUrlByCanvas[CANVAS]).toBe(`${CANVAS}?frame=fr_1`);
  });

  it("ignores a target on another canvas", () => {
    const pool = activateCanvas(createCanvasPoolState(), CANVAS, {
      targetUrl: "https://canvas.example.com/settings",
    });
    expect(pool.entries[0]!.initialUrl).toBe(CANVAS);
  });
});
