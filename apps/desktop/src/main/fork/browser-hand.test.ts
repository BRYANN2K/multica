import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handScript, type HandMove } from "./browser-hand";
import { AgentPage } from "./browser-page";

vi.mock("electron", () => ({ nativeImage: {} }));

/** Run it as the page would. */
const run = (...moves: HandMove[]) => (0, eval)(handScript(moves)) as Promise<{ ok: boolean; error?: string }>;

describe("the agent's hand", () => {
  let seen: string[] = [];
  let under: Element;
  const note = (event: Event) => void seen.push(`${event.type}:${(event.target as Element).id}`);
  const TYPES = ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick", "dragstart", "drop", "dragend"];
  const on = (id: string) => (under = document.getElementById(id)!);
  const press = (count = 1) => run({ do: "down", x: 5, y: 5, count }, { do: "up", x: 5, y: 5, count });

  beforeEach(() => {
    document.body.innerHTML = `<button id="save">Save</button><input id="box" type="checkbox" /><select id="list"></select><div id="thumb"></div><div id="card" draggable="true"></div><div id="column"></div>`;
    seen = [];
    // jsdom only accepts its own window in an event, not the one vitest shows.
    Object.defineProperty(document, "defaultView", { configurable: true, value: (globalThis as never as { jsdom: { window: Window } }).jsdom.window });
    document.elementFromPoint = () => under;
    document.caretRangeFromPoint = () => null;
    for (const type of TYPES) document.addEventListener(type, note);
  });
  afterEach(() => {
    for (const type of TYPES) document.removeEventListener(type, note);
  });

  it("clicks as the browser would, focus included", async () => {
    on("save");
    await press();
    expect(seen).toEqual(["pointerdown:save", "mousedown:save", "pointerup:save", "mouseup:save", "click:save"]);
    expect(document.activeElement?.id).toBe("save");
    await press(2);
    expect(seen.at(-1)).toBe("dblclick:save");
    on("box");
    await press();
    expect(document.querySelector<HTMLInputElement>("#box")!.checked).toBe(true);
  });

  it("leaves the focus where it is when the page asks for that", async () => {
    on("save").addEventListener("pointerdown", (event) => event.preventDefault());
    await press();
    expect(seen).toEqual(["pointerdown:save", "pointerup:save", "click:save"]);
    expect(document.activeElement).toBe(document.body);
  });

  it("keeps sending a drag to the element that captured it, then forgets it", async () => {
    const thumb = on("thumb");
    const at: number[] = [];
    thumb.addEventListener("pointerdown", (event) => thumb.setPointerCapture((event as PointerEvent).pointerId));
    thumb.addEventListener("pointermove", (event) => at.push((event as PointerEvent).clientX));
    const own = Element.prototype.setPointerCapture;
    await run({ do: "down", x: 5, y: 5 });
    on("column");
    await run({ do: "move", x: 40, y: 5 }, { do: "move", x: 80, y: 5 });
    expect(thumb.hasPointerCapture(1)).toBe(true);
    await run({ do: "up", x: 80, y: 5 });
    expect(at).toEqual([40, 80]);
    expect(Element.prototype.setPointerCapture).toBe(own);
  });

  it("does not open what the system would draw over the person's work", async () => {
    on("list");
    expect(await press()).toMatchObject({ ok: false, error: expect.stringContaining("fill") });
    expect(seen).toEqual([]);
  });
});

describe("AgentPage", () => {
  it("never sends a real press: it would take the person's keyboard", async () => {
    const sendCommand = vi.fn(async (_method: string, _params?: { type?: string }) => ({}));
    const sendInputEvent = vi.fn();
    const guest = {
      debugger: { isAttached: () => false, attach: vi.fn(), sendCommand },
      hostWebContents: null,
      executeJavaScript: async () => ({ ok: true, x: 5, y: 5, checked: false }),
      getZoomFactor: () => 1,
      listeners: () => [],
      ...Object.fromEntries(["setBackgroundThrottling", "removeAllListeners", "on", "once", "off"].map((name) => [name, vi.fn()])),
      sendInputEvent,
    };
    const page = new AgentPage(guest as never);
    await page.click("#save", 2);
    await page.dragTo("#card", { x: 90, y: 90 });
    await page.pointer("down", { x: 1, y: 1 });
    await page.pointer("move", { x: 9, y: 9 });
    await page.pointer("up", null);
    await page.type("a");
    const mouse = sendCommand.mock.calls.filter(([method]) => method === "Input.dispatchMouseEvent");
    expect(new Set(mouse.map(([, params]) => params?.type))).toEqual(new Set(["mouseMoved"]));
    expect(sendInputEvent.mock.calls.map(([event]) => event.type)).toEqual(["keyDown", "char", "keyUp"]);
  });
});
