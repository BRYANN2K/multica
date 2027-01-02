// @vitest-environment node
import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const electronState = vi.hoisted(() => ({
  openExternal: vi.fn(),
  focused: true,
  parent: { id: 1 },
  partitionSession: { name: "design-canvas" },
}));

vi.mock("electron", () => ({
  app: { isReady: () => true, getPath: () => "/tmp" },
  BrowserWindow: {
    fromWebContents: () => electronState.parent,
    getFocusedWindow: () => (electronState.focused ? electronState.parent : null),
  },
  ipcMain: { handle: vi.fn() },
  session: { fromPartition: () => electronState.partitionSession },
}));

vi.mock("../external-url", () => ({
  isSafeExternalHttpUrl: (url: string) => /^https?:\/\//i.test(url),
  openExternalSafely: electronState.openExternal,
}));

vi.mock("../preview-capture", () => ({
  plainUserAgent: (ua: string) => ua,
}));

import { DESIGN_CANVAS_BLOCKED_EVENT, DESIGN_CANVAS_FOCUS_OUT_EVENT, DESIGN_CANVAS_RELOAD_EVENT, DESIGN_CANVAS_SESSION_EVENT } from "../../shared/design-canvas";
import {
  attachDesignCanvasGuest,
  canvasKeyboardAction,
  configureDesignCanvasGuest,
  handleCanvasWindowOpen,
} from "./design-canvas-guest";

describe("design canvas guest lockdown", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    electronState.focused = true;
  });

  it("strips preload, disables node, enables sandbox/isolation, and rejects non-https outside localhost", () => {
    const host = new EventEmitter() as never;
    const prefs: Record<string, unknown> = {
      preload: "/evil/preload.js",
      nodeIntegration: true,
      nodeIntegrationInSubFrames: true,
      sandbox: false,
      contextIsolation: false,
    };
    const prevent = vi.fn();
    expect(
      configureDesignCanvasGuest(host, { preventDefault: prevent }, prefs as never, {
        src: "https://canvas.example.com/c/abc",
      }),
    ).toBe(true);
    expect(prevent).not.toHaveBeenCalled();
    expect(prefs).toEqual({
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      sandbox: true,
      contextIsolation: true,
    });

    // Rejects plain HTTP outside localhost.
    const preventInsecure = vi.fn();
    expect(
      configureDesignCanvasGuest(host, { preventDefault: preventInsecure }, {} as never, {
        src: "http://canvas.example.com/c/abc",
      }),
    ).toBe(false);
    expect(preventInsecure).toHaveBeenCalledTimes(1);

    // Allows localhost HTTP.
    const preventLocal = vi.fn();
    expect(
      configureDesignCanvasGuest(host, { preventDefault: preventLocal }, {} as never, {
        src: "http://localhost:4577/c/local_1",
      }),
    ).toBe(true);
    expect(preventLocal).not.toHaveBeenCalled();
  });

  const attach = (options?: { allowedOrigin?: string }, src = "https://canvas.example.com/c/abc") => {
    const winContents = Object.assign(new EventEmitter(), { focus: vi.fn(), send: vi.fn() });
    const guest = Object.assign(new EventEmitter(), {
      id: 7,
      getURL: () => src,
      setWindowOpenHandler: vi.fn(),
      session: { cookies: new EventEmitter() },
    });
    attachDesignCanvasGuest({ webContents: winContents, isDestroyed: () => false } as never, guest as never, vi.fn(), options);
    return { guest, winContents };
  };

  it("tells the window when the canvas session gets a cookie, at a bounded pace, until the guest is gone", () => {
    vi.useFakeTimers();
    try {
      const { guest, winContents } = attach();
      const cookies = guest.session.cookies;
      const told = () => winContents.send.mock.calls.filter(([channel]) => channel === DESIGN_CANVAS_SESSION_EVENT).length;
      cookies.emit("changed", {}, {}, "explicit", true);
      vi.advanceTimersByTime(5_000);
      expect(told()).toBe(0);
      for (let i = 0; i < 10; i++) {
        cookies.emit("changed", {}, {}, "inserted", false);
        vi.advanceTimersByTime(400);
      }
      expect(told()).toBe(2);
      guest.emit("destroyed");
      vi.advanceTimersByTime(5_000);
      expect(told()).toBe(2);
      expect(cookies.listenerCount("changed")).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops a navigation that leaves the canvas and tells the person instead of opening a browser", () => {
    const { guest, winContents } = attach({ allowedOrigin: "https://canvas.example.com" });
    const go = (name: string, url: string, ...rest: unknown[]) => {
      const event = { preventDefault: vi.fn() };
      guest.emit(name, event, url, ...rest);
      return event.preventDefault.mock.calls.length > 0;
    };
    expect(go("will-navigate", "https://canvas.example.com/login")).toBe(false);
    expect(winContents.send).not.toHaveBeenCalled();

    expect(go("will-navigate", "https://id.example.net/oauth?state=x")).toBe(true);
    expect(winContents.send).toHaveBeenLastCalledWith(DESIGN_CANVAS_BLOCKED_EVENT, {
      guestId: 7,
      url: "https://id.example.net/oauth?state=x",
    });
    // Look-alike hosts, another port, another scheme, a server redirect.
    expect(go("will-navigate", "https://canvas.example.com.evil.example/c/abc")).toBe(true);
    expect(go("will-navigate", "https://canvas.example.com:8443/c/abc")).toBe(true);
    expect(go("will-navigate", "http://canvas.example.com/c/abc")).toBe(true);
    expect(go("will-redirect", "https://id.example.net/", false, true)).toBe(true);
    expect(go("will-redirect", "https://cdn.example.net/", false, false)).toBe(false);

    winContents.send.mockClear();
    expect(go("will-navigate", "file:///etc/passwd")).toBe(true);
    expect(winContents.send).not.toHaveBeenCalled();
    expect(electronState.openExternal).not.toHaveBeenCalled();
  });

  it("lets a guest of unknown origin go nowhere", () => {
    const { guest } = attach(undefined, "about:blank");
    const event = { preventDefault: vi.fn() };
    guest.emit("will-navigate", event, "https://anything.example.net/");
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
  });

  it("never opens a window on the canvas session, whatever size the page asks for", () => {
    for (const click of [
      { url: "https://other.example.com/help", disposition: "foreground-tab", features: "" },
      { url: "https://auth.example.com/oauth", disposition: "new-window", features: "width=500,height=640" },
    ] as const) {
      expect(handleCanvasWindowOpen(click, electronState.openExternal)).toEqual({ action: "deny" });
      expect(electronState.openExternal).toHaveBeenLastCalledWith(click.url);
    }
    electronState.openExternal.mockClear();
    handleCanvasWindowOpen({ url: "about:blank" }, electronState.openExternal);
    electronState.focused = false;
    handleCanvasWindowOpen({ url: "https://other.example.com/" }, electronState.openExternal);
    expect(electronState.openExternal).not.toHaveBeenCalled();
  });

  it("holds a page's dialog until the person is back in the window", () => {
    const { guest } = attach({ allowedOrigin: "https://canvas.example.com" });
    expect(guest.listenerCount("-run-dialog")).toBe(1);
  });

  it("moves keyboard focus out of the webview on F6 / Alt+Escape and forwards app shortcuts", () => {
    expect(
      canvasKeyboardAction({ type: "keyDown", key: "F6", meta: false, control: false, alt: false, shift: false }),
    ).toBe("focus-out");
    expect(
      canvasKeyboardAction({ type: "keyDown", key: "Escape", meta: false, control: false, alt: true, shift: false }),
    ).toBe("focus-out");
    expect(
      canvasKeyboardAction({ type: "keyDown", key: "r", meta: true, control: false, alt: false, shift: false }, "darwin"),
    ).toBe("reload");

    const winContents = Object.assign(new EventEmitter(), { focus: vi.fn(), send: vi.fn() });
    const window = { webContents: winContents } as never;
    const guest = Object.assign(new EventEmitter(), {
      getURL: () => "https://canvas.example.com/c/abc",
      session: { cookies: new EventEmitter() },
      setWindowOpenHandler: vi.fn(),
    });
    const appShortcut = vi.fn();

    attachDesignCanvasGuest(window, guest as never, appShortcut, {
      allowedOrigin: "https://canvas.example.com",
    });

    const f6Event = { preventDefault: vi.fn() };
    guest.emit("before-input-event", f6Event, {
      type: "keyDown",
      key: "F6",
      meta: false,
      control: false,
      alt: false,
      shift: false,
      isAutoRepeat: false,
    });
    expect(f6Event.preventDefault).toHaveBeenCalledTimes(1);
    expect(winContents.focus).toHaveBeenCalledTimes(1);
    expect(winContents.send).toHaveBeenCalledWith(DESIGN_CANVAS_FOCUS_OUT_EVENT);

    const reloadEvent = { preventDefault: vi.fn() };
    guest.emit("before-input-event", reloadEvent, {
      type: "keyDown",
      key: "F5",
      meta: false,
      control: false,
      alt: false,
      shift: false,
      isAutoRepeat: false,
    });
    expect(reloadEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(winContents.send).toHaveBeenCalledWith(DESIGN_CANVAS_RELOAD_EVENT);

    // Other keys (not zoom) are forwarded to appShortcut.
    const otherEvent = { preventDefault: vi.fn() };
    guest.emit("before-input-event", otherEvent, {
      type: "keyDown",
      key: "k",
      meta: true,
      control: false,
      alt: false,
      shift: false,
      isAutoRepeat: false,
    });
    expect(appShortcut).toHaveBeenCalledTimes(1);
  });
});
