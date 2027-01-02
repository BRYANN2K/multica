/**
 * Shared IPC contract for the isolated design canvas webview and its
 * main-process HTTP client.
 */
import type {
  CanvasFrameSummary,
  CanvasOverviewSummary,
  CanvasUserSummary,
} from "@multica/core/design-canvas";

/** Dedicated persistent Electron session partition for design canvases.
 *  Strictly separate from `persist:multica-preview` so built-in browser agents
 *  never reach the design canvas or its session cookies. */
export const DESIGN_CANVAS_PARTITION = "persist:multica-design-canvas";

export const DESIGN_CANVAS_CHECK_SESSION = "fork-design-canvas:check-session";
export const DESIGN_CANVAS_READ_CANVAS_NAME = "fork-design-canvas:read-canvas-name";
export const DESIGN_CANVAS_READ_CANVAS_FRAMES = "fork-design-canvas:read-canvas-frames";
export const DESIGN_CANVAS_READ_FRAME = "fork-design-canvas:read-frame";
export const DESIGN_CANVAS_READ_THUMBNAIL = "fork-design-canvas:read-thumbnail";
export const DESIGN_CANVAS_APPROVE_FRAME = "fork-design-canvas:approve-frame";

export const DESIGN_CANVAS_FOCUS_OUT_EVENT = "fork-design-canvas:focus-out";
/** The page tried to leave the canvas's site, and was stopped. */
export const DESIGN_CANVAS_BLOCKED_EVENT = "fork-design-canvas:blocked";
/** The canvas session got a cookie: the person may have just signed in. */
export const DESIGN_CANVAS_SESSION_EVENT = "fork-design-canvas:session-changed";
export const DESIGN_CANVAS_RELOAD_EVENT = "fork-design-canvas:reload";

export type CanvasClientErrorKind =
  | "invalid-canvas-url"
  | "insecure-origin"
  | "wrong-origin"
  | "route-not-allowed"
  | "signed-out"
  | "forbidden"
  | "not-found"
  | "conflict"
  /** The canvas refuses for now: the frame is still being drawn. */
  | "busy"
  | "offline"
  | "server-error";

export type CanvasSessionResult =
  | { ok: true; user: CanvasUserSummary }
  | { ok: false; kind: CanvasClientErrorKind; error?: string };

export type CanvasNameResult =
  | { ok: true; name: string | null }
  | { ok: false; kind: CanvasClientErrorKind; error?: string };

export type CanvasFramesResult =
  | { ok: true; overview: CanvasOverviewSummary }
  | { ok: false; kind: CanvasClientErrorKind; error?: string };

export type CanvasFrameReadResult =
  | { ok: true; frame: CanvasFrameSummary; elementName: string | null }
  | { ok: false; kind: CanvasClientErrorKind; error?: string };

export type CanvasThumbnailResult =
  | { ok: true; dataUrl: string }
  | { ok: false; kind: CanvasClientErrorKind; error?: string };

export type CanvasApproveResult =
  | { ok: true; frame: CanvasFrameSummary }
  | { ok: false; kind: "conflict"; error: string; currentFrame: CanvasFrameSummary | null }
  | { ok: false; kind: Exclude<CanvasClientErrorKind, "conflict">; error?: string };

export interface CanvasApproveRequest {
  canvasUrl: string;
  frameId: string;
  expectedUpdatedAt: number;
  /** Optional explicit status id from the canvas's `frameStatuses`; defaults to the canvas's first approved status. */
  statusId?: string;
}

export interface CanvasBlockedNavigation {
  /** `webContents` id of the canvas page. */
  guestId: number;
  url: string;
}

export interface ForkDesignCanvasApi {
  checkSession: (canvasUrl: string) => Promise<CanvasSessionResult>;
  readCanvasName: (canvasUrl: string, canvasId: string, force?: boolean) => Promise<CanvasNameResult>;
  readCanvasFrames: (canvasUrl: string, canvasId: string, force?: boolean) => Promise<CanvasFramesResult>;
  readFrame: (
    canvasUrl: string,
    frameId: string,
    elementId?: string,
    force?: boolean,
  ) => Promise<CanvasFrameReadResult>;
  readThumbnail: (canvasUrl: string, frameId: string, force?: boolean) => Promise<CanvasThumbnailResult>;
  approveFrame: (request: CanvasApproveRequest) => Promise<CanvasApproveResult>;
  onFocusOut: (listener: () => void) => () => void;
  onReload: (listener: () => void) => () => void;
  onSessionChanged: (listener: () => void) => () => void;
  onBlocked: (listener: (blocked: CanvasBlockedNavigation) => void) => () => void;
}
