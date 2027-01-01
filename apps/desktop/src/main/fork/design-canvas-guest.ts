/**
 * Electron main-process lockdown and IPC registration for design canvas
 * webviews (`persist:multica-design-canvas`).
 *
 * - Strictly separate partition from `persist:multica-preview`, out of reach
 *   of agents that drive the built-in browser.
 * - Identical guest lockdown: no Node, no preload from the page, sandboxed,
 *   context-isolated.
 * - Refuses non-HTTPS origins outside localhost at attach time.
 * - Keeps main-frame navigation on the canvas's own origin; anything leaving
 *   the origin opens in the normal system browser.
 * - Popups and downloads follow the same rules as other webviews (small
 *   sign-in popups allowed only while the person is here, locked down; normal
 *   new-window attempts denied and external links sent to the system browser).
 * - Keyboard focus out (`F6`, `Alt+Escape`, `Cmd/Ctrl+Shift+Escape`) and
 *   app shortcuts are forwarded cleanly out of the webview.
 */
import { join } from "node:path";
import {
  app,
  BrowserWindow,
  ipcMain,
  session,
  type Event as ElectronEvent,
  type HandlerDetails,
  type Input,
  type WebContents,
  type WindowOpenHandlerResponse,
} from "electron";
import { canvasOriginOf } from "@multica/core/design-canvas";
import {
  DESIGN_CANVAS_APPROVE_FRAME,
  DESIGN_CANVAS_CHECK_SESSION,
  DESIGN_CANVAS_FOCUS_OUT_EVENT,
  DESIGN_CANVAS_PARTITION,
  DESIGN_CANVAS_READ_CANVAS_FRAMES,
  DESIGN_CANVAS_READ_CANVAS_NAME,
  DESIGN_CANVAS_READ_FRAME,
  DESIGN_CANVAS_READ_THUMBNAIL,
  DESIGN_CANVAS_RELOAD_EVENT,
  type CanvasApproveRequest,
} from "../../shared/design-canvas";
import { isSafeExternalHttpUrl, openExternalSafely } from "../external-url";
import { plainUserAgent } from "../preview-capture";
import { DesignCanvasClient } from "./design-canvas-client";
import { personIsHere } from "./page-front";

const DENY = { action: "deny" } as const;

/** Same foreground-only permission rules as preview webviews. */
const IN_FRONT = ["openExternal", "fullscreen", "media", "display-capture", "geolocation"];

/** Zoom keys belong to the canvas page, which has its own zoom controls. */
const isZoom = (key: string) => ["=", "+", "-", "_", "0"].includes(key);

/** A page that gives its window a size wants a small sign-in popup. */
const wantsPopup = ({ disposition, features }: Pick<HandlerDetails, "disposition" | "features">) =>
  disposition === "new-window" && /\b(width|height|popup)\b/.test(features);

/** Tracks the allowed origin for each design canvas guest (set on will-attach / first load). */
const guestOrigins = new WeakMap<WebContents, string>();

/** Last validated origin queued from will-attach-webview for the host window. */
const pendingOrigins = new WeakMap<WebContents, string[]>();

export function isDesignCanvasGuest(guest: WebContents): boolean {
  try {
    return guest.session === session.fromPartition(DESIGN_CANVAS_PARTITION);
  } catch {
    return false;
  }
}

/**
 * Lock down a design canvas `<webview>` before it attaches. Refuses any src
 * that is not a valid canvas URL or uses non-HTTPS outside localhost.
 */
export function configureDesignCanvasGuest(
  host: WebContents,
  event: { preventDefault: () => void },
  webPreferences: Electron.WebPreferences,
  params: Record<string, string>,
): boolean {
  delete webPreferences.preload;
  webPreferences.nodeIntegration = false;
  webPreferences.nodeIntegrationInSubFrames = false;
  webPreferences.sandbox = true;
  webPreferences.contextIsolation = true;

  const src = params.src ?? "";
  const origin = canvasOriginOf(src);
  if (!origin) {
    event.preventDefault();
    return false;
  }
  const queue = pendingOrigins.get(host) ?? [];
  queue.push(origin);
  pendingOrigins.set(host, queue);
  return true;
}

export function isSameCanvasOrigin(url: string, allowedOrigin: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.origin === allowedOrigin;
  } catch {
    return false;
  }
}

/** Decide how a design canvas guest's `window.open` / `target=_blank` is handled. */
export function handleCanvasWindowOpen(
  guest: WebContents,
  click: Pick<HandlerDetails, "url" | "disposition" | "features">,
  openExternal: (url: string) => unknown = openExternalSafely,
): WindowOpenHandlerResponse {
  const { url } = click;
  if (!personIsHere()) return DENY;

  if (wantsPopup(click)) {
    if (url !== "about:blank" && !isSafeExternalHttpUrl(url)) return DENY;
    const parent = BrowserWindow.fromWebContents(guest.hostWebContents ?? guest) ?? undefined;
    return {
      action: "allow",
      overrideBrowserWindowOptions: {
        parent,
        autoHideMenuBar: true,
        fullscreenable: false,
        webPreferences: {
          preload: undefined,
          nodeIntegration: false,
          nodeIntegrationInSubFrames: false,
          sandbox: true,
          contextIsolation: true,
        },
      },
    };
  }

  // Any non-popup window.open or target="_blank" is denied and, when safe, opened in the normal browser.
  if (isSafeExternalHttpUrl(url)) void openExternal(url);
  return DENY;
}

export interface CanvasKeyInput {
  type: string;
  key: string;
  meta: boolean;
  control: boolean;
  alt: boolean;
  shift: boolean;
}

/** Decide whether a keydown inside the canvas webview should move focus out or reload. */
export function canvasKeyboardAction(
  input: CanvasKeyInput,
  platform: NodeJS.Platform = process.platform,
): "focus-out" | "reload" | null {
  if (input.type !== "keyDown") return null;
  const primary = platform === "darwin" ? input.meta && !input.control : input.control && !input.meta;

  if (input.key === "F6") return "focus-out";
  if (input.key === "Escape" && (input.alt || (primary && input.shift))) return "focus-out";
  if (input.key === "F5") return "reload";
  if (primary && !input.alt && input.key.toLowerCase() === "r") return "reload";
  return null;
}

/**
 * Attach navigation, popup, and keyboard rules to a design canvas guest.
 * Never attaches the built-in browser's agent bridge.
 */
export function attachDesignCanvasGuest(
  window: BrowserWindow,
  guest: WebContents,
  appShortcut: (event: ElectronEvent, input: Input) => void,
  options?: {
    allowedOrigin?: string;
    openExternal?: (url: string) => unknown;
  },
): void {
  const openExternal = options?.openExternal ?? openExternalSafely;
  const queued = pendingOrigins.get(window.webContents);
  const initialOrigin =
    options?.allowedOrigin ?? queued?.shift() ?? canvasOriginOf(guest.getURL()) ?? "";
  if (initialOrigin) guestOrigins.set(guest, initialOrigin);

  const guardNavigation = (event: { preventDefault: () => void }, url: string) => {
    const allowed = guestOrigins.get(guest);
    if (!allowed || isSameCanvasOrigin(url, allowed)) return;
    event.preventDefault();
    if (isSafeExternalHttpUrl(url)) void openExternal(url);
  };

  guest.on("will-navigate", (event, url) => guardNavigation(event, url));
  guest.on("will-redirect", (event, url, _isInPlace, isMainFrame) => {
    if (isMainFrame) guardNavigation(event, url);
  });

  guest.setWindowOpenHandler((click) => handleCanvasWindowOpen(guest, click, openExternal));
  guest.on("did-create-window", (popup) => {
    const updateTitle = (title = popup.webContents.getTitle()) => {
      const host = URL.parse(popup.webContents.getURL())?.host;
      popup.setTitle([host, title].filter(Boolean).join(" · "));
    };
    popup.on("page-title-updated", (event, title) => {
      event.preventDefault();
      updateTitle(title);
    });
    popup.webContents.on("did-navigate", () => updateTitle());
    popup.webContents.setWindowOpenHandler((click) =>
      handleCanvasWindowOpen(popup.webContents, click, openExternal),
    );
  });

  guest.on("before-input-event", (event, input) => {
    const action = canvasKeyboardAction(input);
    if (action === "focus-out") {
      event.preventDefault();
      if (!input.isAutoRepeat) {
        window.webContents.focus();
        window.webContents.send(DESIGN_CANVAS_FOCUS_OUT_EVENT);
      }
      return;
    }
    if (action === "reload") {
      event.preventDefault();
      if (!input.isAutoRepeat) {
        window.webContents.send(DESIGN_CANVAS_RELOAD_EVENT);
      }
      return;
    }
    if (!isZoom(input.key)) {
      appShortcut(event, input);
    }
  });
}

let activeClient: DesignCanvasClient | null = null;

/** Configure the dedicated session partition and register the canvas IPC handlers. */
export function setupDesignCanvas(): DesignCanvasClient {
  if (!app.isReady()) {
    throw new Error("setupDesignCanvas must run after app.ready");
  }
  const canvasSession = session.fromPartition(DESIGN_CANVAS_PARTITION);
  canvasSession.setUserAgent(plainUserAgent(canvasSession.getUserAgent()));
  canvasSession.on("will-download", (_event, item) => {
    item.setSaveDialogOptions({ defaultPath: join(app.getPath("downloads"), item.getFilename()) });
  });
  canvasSession.setPermissionRequestHandler((_guest, permission, allow) =>
    allow(!IN_FRONT.includes(permission) || personIsHere()),
  );

  const client = new DesignCanvasClient((input, init) => canvasSession.fetch(input, init));
  activeClient = client;

  ipcMain.handle(DESIGN_CANVAS_CHECK_SESSION, (_event, canvasUrl: string) =>
    client.checkSession(String(canvasUrl ?? "")),
  );
  ipcMain.handle(
    DESIGN_CANVAS_READ_CANVAS_NAME,
    (_event, req: { canvasUrl: string; canvasId: string; force?: boolean }) =>
      client.readCanvasName(String(req?.canvasUrl ?? ""), String(req?.canvasId ?? ""), Boolean(req?.force)),
  );
  ipcMain.handle(
    DESIGN_CANVAS_READ_CANVAS_FRAMES,
    (_event, req: { canvasUrl: string; canvasId: string; force?: boolean }) =>
      client.readCanvasFrames(String(req?.canvasUrl ?? ""), String(req?.canvasId ?? ""), Boolean(req?.force)),
  );
  ipcMain.handle(
    DESIGN_CANVAS_READ_FRAME,
    (_event, req: { canvasUrl: string; frameId: string; elementId?: string; force?: boolean }) =>
      client.readFrame(
        String(req?.canvasUrl ?? ""),
        String(req?.frameId ?? ""),
        req?.elementId ? String(req.elementId) : undefined,
        Boolean(req?.force),
      ),
  );
  ipcMain.handle(
    DESIGN_CANVAS_READ_THUMBNAIL,
    (_event, req: { canvasUrl: string; frameId: string; force?: boolean }) =>
      client.readThumbnail(String(req?.canvasUrl ?? ""), String(req?.frameId ?? ""), Boolean(req?.force)),
  );
  ipcMain.handle(DESIGN_CANVAS_APPROVE_FRAME, (_event, req: CanvasApproveRequest) =>
    client.approveFrame(req),
  );

  return client;
}

export function getDesignCanvasClient(): DesignCanvasClient | null {
  return activeClient;
}
