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

import { DESIGN_CANVAS_FOCUS_OUT_EVENT, DESIGN_CANVAS_RELOAD_EVENT } from "../../shared/design-canvas";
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

  it("blocks off-origin navigation and opens it in the normal browser", () => {
    const winContents = Object.assign(new EventEmitter(), { focus: vi.fn(), send: vi.fn() });
    const window = { webContents: winContents } as never;
    const guest = Object.assign(new EventEmitter(), {
      getURL: () => "https://canvas.example.com/c/abc",
      setWindowOpenHandler: vi.fn(),
    });
    const appShortcut = vi.fn();

    attachDesignCanvasGuest(window, guest as never, appShortcut, {
      allowedOrigin: "https://canvas.example.com",
      openExternal: electronState.openExternal,
    });

    // Same-origin navigation is allowed.
    const sameNav = { preventDefault: vi.fn() };
    guest.emit("will-navigate", sameNav, "https://canvas.example.com/login");
    expect(sameNav.preventDefault).not.toHaveBeenCalled();
    expect(electronState.openExternal).not.toHaveBeenCalled();

    // Off-origin navigation is prevented and opened externally.
    const externalNav = { preventDefault: vi.fn() };
    guest.emit("will-navigate", externalNav, "https://other.example.com/docs");
    expect(externalNav.preventDefault).toHaveBeenCalledTimes(1);
    expect(electronState.openExternal).toHaveBeenCalledWith("https://other.example.com/docs");

    // Non-http off-origin navigation is prevented and NOT opened externally.
    const fileNav = { preventDefault: vi.fn() };
    guest.emit("will-navigate", fileNav, "file:///etc/passwd");
    expect(fileNav.preventDefault).toHaveBeenCalledTimes(1);
    expect(electronState.openExternal).toHaveBeenCalledTimes(1);
  });

  it("denies arbitrary new windows, opens external links in browser, and locks down sign-in popups", () => {
    const guest = Object.assign(new EventEmitter(), { hostWebContents: new EventEmitter() });

    // Regular window.open / target=_blank -> denied and opened in normal browser.
    expect(
      handleCanvasWindowOpen(
        guest as never,
        { url: "https://other.example.com/help", disposition: "foreground-tab", features: "" },
        electronState.openExternal,
      ),
    ).toEqual({ action: "deny" });
    expect(electronState.openExternal).toHaveBeenCalledWith("https://other.example.com/help");

    // Sign-in popup with explicit size while person is focused -> allowed, locked down.
    const popup = handleCanvasWindowOpen(
      guest as never,
      { url: "https://auth.example.com/oauth", disposition: "new-window", features: "width=500,height=640" },
      electronState.openExternal,
    );
    expect(popup).toMatchObject({
      action: "allow",
      overrideBrowserWindowOptions: {
        webPreferences: {
          preload: undefined,
          nodeIntegration: false,
          nodeIntegrationInSubFrames: false,
          sandbox: true,
          contextIsolation: true,
        },
      },
    });

    // Denied when person is in another app.
    electronState.focused = false;
    expect(
      handleCanvasWindowOpen(
        guest as never,
        { url: "https://auth.example.com/oauth", disposition: "new-window", features: "width=500,height=640" },
        electronState.openExternal,
      ),
    ).toEqual({ action: "deny" });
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
