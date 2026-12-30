// A page in an agent's hands. Clicks and keys behave like a person's: they need
// the element to be there, in view and uncovered. They work while the tab is in
// the background, and never take the keyboard or the screen from the person.

import { nativeImage, type WebContents } from "electron";
import { handScript, type HandMove } from "./browser-hand";
import { typeAsAgent } from "./page-shortcuts";
import { parseKey, type PageKey } from "./browser-keys";
import { RUN_DIALOG, takeHeldDialog, type DialogAnswer, type DialogListener } from "./page-front";
import { AUDIT_SCRIPT, describeScript, fillScript, pointScript, scrollScript, snapshotScript } from "./browser-scripts";

export interface PagePoint {
  x: number;
  y: number;
}

interface Box extends PagePoint {
  width: number;
  height: number;
}

export interface PageMedia {
  scheme?: "light" | "dark" | "";
  reducedMotion?: boolean;
}

export interface PageDialog {
  type: string;
  message: string;
}

/** Printing opens a system panel. It comes back with the page. */
const NO_PRINT = `(() => { const key = Symbol.for("multica.print"); if (!window[key]) { window[key] = window.print; window.print = () => {}; } })()`;
const PRINT_BACK = `(() => { const key = Symbol.for("multica.print"); if (window[key]) { window.print = window[key]; delete window[key]; } })()`;

/** An answer meant for the agent: what is wrong and what to do about it. */
export class PageError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type Outcome = { ok: boolean; status?: number; error?: string } & Record<string, unknown>;

/** Past this, a picture is too large to look at. */
const MAX_SHOT_HEIGHT = 12_000;

const inUse = new Set<AgentPage>();

/** The agent's page behind a guest, or nothing when a person has it. */
export const agentPageOf = (guest: WebContents): AgentPage | undefined =>
  [...inUse].find((page) => page.shows(guest));

export class AgentPage {
  private dialog: (PageDialog & { answer: DialogAnswer; showInstead: () => void }) | null = null;
  private dialogWaiters = new Set<() => void>();
  /** Electron's own way to draw a dialog, set aside while an agent has the page. */
  private systemDialogs: DialogListener[] | null = null;
  private media: PageMedia = {};
  private at: PagePoint = { x: 0, y: 0 };
  private pressed = false;
  private saved: string[] = [];
  private host: WebContents | null = null;

  constructor(
    private readonly guest: WebContents,
    /** Told where the pointer goes, so a person watching sees it. */
    private readonly onPointer: (point: PagePoint, pressed: boolean) => void = () => {},
  ) {}

  shows = (guest: WebContents) => this.guest === guest;

  /** A file the page gave the agent. */
  keep(path: string): void {
    this.saved.push(path);
  }

  /** The files saved since the last time this was asked. */
  takeSaved = () => this.saved.splice(0);

  private readonly onDialog: DialogListener = (info, answer) => {
    this.dialog = {
      type: info.dialogType,
      message: info.messageText,
      answer,
      showInstead: () => this.systemDialogs?.forEach((show) => show(info, answer)),
    };
    for (const wake of this.dialogWaiters) wake();
  };

  /** Take the page: from here on it can put nothing on a person's screen. */
  async take(): Promise<void> {
    const { guest } = this;
    if (guest.debugger.isAttached()) return;
    guest.debugger.attach("1.3");
    // A page out of sight slows its timers and stops drawing. This one is in use.
    this.host = guest.hostWebContents;
    inUse.add(this);
    guest.setBackgroundThrottling(false);
    this.host?.setBackgroundThrottling(false);
    this.systemDialogs = guest.listeners(RUN_DIALOG as never) as DialogListener[];
    guest.removeAllListeners(RUN_DIALOG as never);
    guest.on(RUN_DIALOG as never, this.onDialog as never);
    // One that opened while the page was loading is the agent's to answer.
    const held = takeHeldDialog(guest);
    if (held) this.onDialog(...held);
    // A page that waits on a dialog runs nothing until it is answered.
    void guest.executeJavaScript(NO_PRINT).catch(() => {});
    await Promise.all([
      guest.debugger.sendCommand("Page.enable"),
      guest.debugger.sendCommand("Page.addScriptToEvaluateOnNewDocument", { source: NO_PRINT }),
      guest.debugger.sendCommand("Page.setInterceptFileChooserDialog", { enabled: true }),
      guest.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true }),
    ]);
    await this.applyMedia();
  }

  /** Give the page back: its dialogs, pickers and drags are the person's again. */
  giveBack(): void {
    const { guest, dialog, systemDialogs } = this;
    if (guest.isDestroyed()) return;
    // Let go of what the agent still held, or the page would ignore the person's mouse.
    if (this.pressed) void guest.executeJavaScript(handScript([{ do: "up", ...this.at }])).catch(() => {});
    void guest.executeJavaScript(PRINT_BACK).catch(() => {});
    if (guest.debugger.isAttached()) guest.debugger.detach();
    guest.setBackgroundThrottling(true);
    this.rest();
    guest.off(RUN_DIALOG as never, this.onDialog as never);
    for (const show of systemDialogs ?? []) guest.on(RUN_DIALOG as never, show as never);
    dialog?.showInstead();
    this.dialog = null;
    this.systemDialogs = null;
    this.pressed = false;
  }

  /** The window may sleep again once no agent uses any of its pages. */
  rest(): void {
    if (!inUse.delete(this)) return;
    const { host } = this;
    if (host && !host.isDestroyed() && ![...inUse].some((page) => page.host === host)) host.setBackgroundThrottling(true);
  }

  private async send<T = unknown>(method: string, params: object = {}): Promise<T> {
    await this.take();
    return (await this.guest.debugger.sendCommand(method, params)) as T;
  }

  /**
   * A dialog stops the page until it is answered, and whatever opened it with
   * it. Stop waiting then: the agent has to answer first.
   */
  private async unlessDialog<T>(work: Promise<T>): Promise<T | null> {
    let wake = () => {};
    const opened = new Promise<null>((done) => {
      wake = () => done(null);
      this.dialogWaiters.add(wake);
    });
    work.catch(() => {});
    try {
      return await Promise.race([work, opened]);
    } finally {
      this.dialogWaiters.delete(wake);
    }
  }

  /** Added to every answer while a dialog is open. */
  openDialog(): PageDialog | null {
    return this.dialog && { type: this.dialog.type, message: this.dialog.message };
  }

  /** Every action starts here: the page is the agent's and free to answer. */
  async ready(): Promise<void> {
    await this.take();
    if (!this.dialog) return;
    throw new PageError(
      409,
      `The page is waiting for an answer to its ${this.dialog.type}: ${JSON.stringify(this.dialog.message)}. Run \`multica-browser dialog accept\` or \`dialog dismiss\`.`,
    );
  }

  answerDialog(accept: boolean, text = ""): PageDialog {
    const open = this.dialog;
    if (!open) throw new PageError(404, "No dialog is open");
    this.dialog = null;
    open.answer(accept, text);
    return { type: open.type, message: open.message };
  }

  async evaluate<T>(script: string): Promise<T | null> {
    return this.unlessDialog(this.guest.executeJavaScript(script, true) as Promise<T>);
  }

  private async ask(script: string): Promise<Outcome> {
    const outcome = (await this.evaluate<Outcome>(script)) ?? { ok: true };
    if (!outcome.ok) throw new PageError(outcome.status ?? 500, outcome.error ?? "The page did not answer");
    return outcome;
  }

  snapshot = (interactiveOnly: boolean) => this.evaluate<Record<string, unknown>>(snapshotScript(interactiveOnly));
  describe = (target: string) => this.ask(describeScript(target));
  fill = (target: string, value: string) => this.ask(fillScript(target, value));
  audit = () => this.evaluate<Record<string, unknown>>(AUDIT_SCRIPT);

  /** The pointer passes over the page. Only a press takes the keyboard. */
  private async glide(to: PagePoint): Promise<void> {
    this.at = to;
    const seen = this.zoomed(to);
    this.onPointer(seen, false);
    await this.unlessDialog(this.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...seen }));
  }

  /** Press, move and let go, from inside the page. */
  private async hand(...moves: HandMove[]): Promise<void> {
    const { guest } = this;
    const last = moves.at(-1)!;
    this.at = point(last);
    this.pressed = last.do !== "up";
    this.onPointer(this.zoomed(last), true);
    // What was pressed may lead to another page, and this one never answers.
    let left = () => {};
    const gone = new Promise<Outcome>((done) => {
      left = () => done({ ok: true });
      guest.once("did-navigate", left);
    });
    try {
      const outcome = await Promise.race([this.evaluate<Outcome>(handScript(moves)), gone]);
      if (outcome && !outcome.ok) throw new PageError(outcome.status ?? 500, outcome.error ?? "The page did not answer");
    } catch (error) {
      this.pressed = false;
      throw error;
    } finally {
      guest.off("did-navigate", left);
      if (!this.pressed) this.onPointer(this.zoomed(last), false);
    }
  }

  private async pointOf(target: string, mustReceive: boolean): Promise<Outcome & PagePoint> {
    return (await this.ask(pointScript(target, mustReceive))) as Outcome & PagePoint;
  }

  /** Chrome counts in the pixels of the view, a page in its own. */
  private zoomed({ x, y }: PagePoint): PagePoint {
    const zoom = this.guest.getZoomFactor();
    return { x: Math.round(x * zoom), y: Math.round(y * zoom) };
  }

  async click(target: string, times = 1): Promise<Outcome> {
    const found = await this.pointOf(target, true);
    await this.glide(found);
    for (let count = 1; count <= times && !this.dialog; count++) {
      await this.hand({ do: "down", ...point(found), count }, { do: "up", ...point(found), count });
    }
    return reached(found);
  }

  /** Click a checkbox or a switch only when it is not already as wanted. */
  async check(target: string, wanted: boolean): Promise<Outcome> {
    const before = await this.ask(pointScript(target, false));
    if (before.checked === wanted) return { ...reached(before), checked: wanted, changed: false };
    await this.click(target);
    const after = await this.ask(pointScript(target, false));
    if (after.checked !== wanted) throw new PageError(409, `${String(after.element)} did not change`);
    return { ...reached(after), checked: wanted, changed: true };
  }

  async hover(target: string): Promise<Outcome> {
    const found = await this.pointOf(target, false);
    await this.glide(found);
    return reached(found);
  }

  /** Press on one point, travel and let go on another, as a hand would. */
  async dragTo(from: string | PagePoint, to: string | PagePoint, steps = 12): Promise<Outcome> {
    const start = typeof from === "string" ? await this.pointOf(from, true) : from;
    await this.glide(start);
    await this.hand({ do: "down", ...point(start) });
    // Scrolling now would move the start: read the end where it is.
    const end = typeof to === "string" ? await this.pointOf(to, false) : to;
    for (let step = 1; step <= steps && !this.dialog; step++) {
      await this.hand({
        do: "move",
        x: Math.round(start.x + ((end.x - start.x) * step) / steps),
        y: Math.round(start.y + ((end.y - start.y) * step) / steps),
      });
    }
    await this.hand({ do: "up", ...point(end) });
    if (!this.dialog) await this.glide(end);
    return { ok: true, from: point(start), to: point(end) };
  }

  async pointer(action: string, at: PagePoint | null, wheel = 0): Promise<PagePoint> {
    const to = at ?? this.at;
    if (action === "down" || action === "up") await this.hand({ do: action, ...point(to) });
    else if (action === "move") await (this.pressed ? this.hand({ do: "move", ...point(to) }) : this.glide(to));
    else if (action === "wheel") {
      this.at = to;
      this.onPointer(this.zoomed(to), false);
      await this.send("Input.dispatchMouseEvent", { type: "mouseWheel", ...this.zoomed(to), deltaX: 0, deltaY: wheel });
    } else throw new PageError(400, "Use move, down, up or wheel");
    return point(to);
  }

  /**
   * Electron's own events rather than Chrome's protocol: those are dropped until
   * the page has been clicked, and leave the person's keyboard where it is.
   */
  private stroke({ keyCode, modifiers, text, edit }: PageKey): void {
    const { guest } = this;
    if (edit) return guest[edit]();
    typeAsAgent(guest, () => {
      guest.sendInputEvent({ type: "keyDown", keyCode, modifiers });
      if (text) guest.sendInputEvent({ type: "char", keyCode: text, modifiers });
      guest.sendInputEvent({ type: "keyUp", keyCode, modifiers });
    });
  }

  /** Let the page deal with what it was sent. */
  private settle(): Promise<unknown> {
    return this.evaluate("new Promise((done) => setTimeout(done, 30))");
  }

  async press(combo: string): Promise<void> {
    const key = parseKey(combo);
    if (!key) throw new PageError(400, `Unknown key: ${combo}. Try Enter, Escape, Shift+Tab, ArrowDown or Control+a.`);
    this.stroke(key);
    await this.settle();
  }

  /** Type where the focus is, key by key like a person. */
  async type(text: string): Promise<void> {
    for (const character of text) this.stroke(parseKey(character === "\n" ? "Enter" : character)!);
    await this.settle();
  }

  async upload(target: string, files: string[]): Promise<void> {
    const { element } = await this.ask(describeScript(target));
    if (!String(element).startsWith("input")) throw new PageError(409, `${String(element)} is not a file field`);
    // The snapshot's own ref attribute is the one name both sides know.
    const selector = /^@?e\d+$/.test(target) ? `[data-mc-ref="${target.replace("@", "")}"]` : target;
    const { result } = await this.send<{ result: { objectId?: string } }>("Runtime.evaluate", {
      expression: `document.querySelector(${JSON.stringify(selector)})`,
    });
    await this.send("DOM.setFileInputFiles", { files, objectId: result.objectId });
  }

  async setMedia(media: PageMedia): Promise<PageMedia> {
    this.media = { ...this.media, ...media };
    await this.take();
    await this.applyMedia();
    return this.media;
  }

  private async applyMedia(): Promise<void> {
    const { scheme, reducedMotion } = this.media;
    await this.guest.debugger.sendCommand("Emulation.setEmulatedMedia", {
      features: [
        { name: "prefers-color-scheme", value: scheme || "" },
        { name: "prefers-reduced-motion", value: reducedMotion ? "reduce" : "" },
      ],
    });
  }

  private async capture(clip?: Box): Promise<Buffer> {
    const { data } = await this.send<{ data: string }>("Page.captureScreenshot", {
      format: "png",
      ...(clip ? { clip: { ...clip, scale: 1 } } : {}),
    });
    return Buffer.from(data, "base64");
  }

  /** The part in view, the whole page, or one element. PNG bytes. */
  async screenshot({ full = false, element = "" } = {}): Promise<Buffer> {
    if (element) {
      const found = (await this.ask(pointScript(element, false))) as Outcome & { box: Box; view: Box };
      return this.capture(inside(found.box, found.view));
    }
    return full ? this.wholePage() : this.capture();
  }

  /**
   * Scroll down and join the pictures. Chrome can do it in one go, but in a
   * `<webview>` that repeats the part in view instead of drawing the rest.
   */
  private async wholePage(): Promise<Buffer> {
    const start = await this.evaluate<{ height: number; view: number; at: number }>(
      `({ height: document.documentElement.scrollHeight, view: innerHeight, at: scrollY })`,
    );
    if (!start) throw new PageError(409, "The page is waiting for an answer to a dialog");
    const height = Math.min(start.height, MAX_SHOT_HEIGHT);
    const rows: Buffer[] = [];
    let width = 0;
    let done = 0;
    let scale = 1;
    await this.send("Emulation.setScrollbarsHidden", { hidden: true });
    try {
      while (done < height) {
        const at = await this.evaluate<number>(scrollScript(done, done > 0));
        const image = nativeImage.createFromBuffer(await this.capture());
        const size = image.getSize();
        width = size.width;
        scale = size.height / start.view;
        // The last stretch is shorter than the screen: drop what is already there.
        const skip = Math.round((done - (at ?? done)) * scale);
        const bitmap = image.toBitmap();
        rows.push(bitmap.subarray(skip * width * 4));
        const next = (at ?? done) + start.view;
        if (next <= done) break;
        done = next;
      }
    } finally {
      await this.evaluate(scrollScript(start.at, false));
      await this.send("Emulation.setScrollbarsHidden", { hidden: false });
    }
    const joined = Buffer.concat(rows);
    return nativeImage.createFromBitmap(joined, { width, height: joined.length / 4 / width }).toPNG();
  }
}

/** The part of a box that is in view. */
function inside(box: Box, view: Box): Box {
  const x = Math.max(box.x, view.x);
  const y = Math.max(box.y, view.y);
  return {
    x,
    y,
    width: Math.max(1, Math.min(box.x + box.width, view.x + view.width) - x),
    height: Math.max(1, Math.min(box.y + box.height, view.y + view.height) - y),
  };
}

const point = ({ x, y }: PagePoint): PagePoint => ({ x, y });
const reached = ({ ok, element, x, y }: Outcome): Outcome => ({ ok, element, x, y });
