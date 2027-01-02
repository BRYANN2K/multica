/**
 * Platform bridge for the live design canvas.
 *
 * Desktop injects the isolated Electron `<webview>` surface and main-process
 * session RPCs via `DesignCanvasHostProvider`. Web leaves the default empty
 * host, so canvas views show a clean external link to open the canvas.
 */
import { createContext, useContext, type ComponentType, type Ref } from "react";
import type {
  CanvasFrameSummary,
  CanvasOverviewSummary,
  CanvasSelectionSnapshot,
  CanvasUserSummary,
} from "@multica/core/design-canvas";

export type DesignCanvasErrorKind =
  | "invalid-canvas-url"
  | "insecure-origin"
  | "wrong-origin"
  | "route-not-allowed"
  | "signed-out"
  | "forbidden"
  | "not-found"
  | "conflict"
  | "busy"
  | "offline"
  | "server-error";

export type DesignCanvasSessionResult =
  | { ok: true; user: CanvasUserSummary }
  | { ok: false; kind: DesignCanvasErrorKind; error?: string };

export type DesignCanvasNameResult =
  | { ok: true; name: string | null }
  | { ok: false; kind: DesignCanvasErrorKind; error?: string };

export type DesignCanvasFramesResult =
  | { ok: true; overview: CanvasOverviewSummary }
  | { ok: false; kind: DesignCanvasErrorKind; error?: string };

export type DesignCanvasFrameReadResult =
  | { ok: true; frame: CanvasFrameSummary; elementName: string | null }
  | { ok: false; kind: DesignCanvasErrorKind; error?: string };

export type DesignCanvasThumbnailResult =
  | { ok: true; dataUrl: string }
  | { ok: false; kind: DesignCanvasErrorKind; error?: string };

export type DesignCanvasApproveResult =
  | { ok: true; frame: CanvasFrameSummary }
  | { ok: false; kind: "conflict"; error: string; currentFrame: CanvasFrameSummary | null }
  | { ok: false; kind: Exclude<DesignCanvasErrorKind, "conflict">; error?: string };

export interface DesignCanvasApproveRequest {
  canvasUrl: string;
  frameId: string;
  expectedUpdatedAt: number;
  statusId?: string;
}

export interface DesignCanvasSurfaceState {
  url: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  error: "offline" | "crashed" | "signed-out" | null;
  errorDetail?: string;
  /** An address of another site the page tried to go to, and was not let. */
  blockedUrl?: string;
}

export interface DesignCanvasSurfaceHandle {
  back: () => void;
  forward: () => void;
  reload: () => void;
  focusCanvas: () => void;
  checkSignIn: () => void;
  applyFrame: (frame: CanvasFrameSummary) => void;
}

export interface DesignCanvasSurfaceProps {
  canvasUrl: string;
  targetUrl?: string;
  fallbackCanvasName?: string | null;
  issueId: string;
  readOnly?: boolean;
  onSelectionChange?: (selection: CanvasSelectionSnapshot) => void;
  onSurfaceStateChange?: (state: DesignCanvasSurfaceState) => void;
  onFocusOut?: () => void;
  surfaceRef?: Ref<DesignCanvasSurfaceHandle>;
}

export interface DesignCanvasHost {
  /** Embedded desktop canvas surface. Undefined on web (falls back to link). */
  Surface?: ComponentType<DesignCanvasSurfaceProps>;
  checkSession?: (canvasUrl: string) => Promise<DesignCanvasSessionResult>;
  readCanvasName?: (canvasUrl: string, canvasId: string, force?: boolean) => Promise<DesignCanvasNameResult>;
  readCanvasFrames?: (canvasUrl: string, canvasId: string, force?: boolean) => Promise<DesignCanvasFramesResult>;
  readFrame?: (
    canvasUrl: string,
    frameId: string,
    elementId?: string,
    force?: boolean,
  ) => Promise<DesignCanvasFrameReadResult>;
  readThumbnail?: (canvasUrl: string, frameId: string, force?: boolean) => Promise<DesignCanvasThumbnailResult>;
  approveFrame?: (req: DesignCanvasApproveRequest) => Promise<DesignCanvasApproveResult>;
}

const EMPTY_HOST: DesignCanvasHost = {};

const Context = createContext<DesignCanvasHost>(EMPTY_HOST);

export const DesignCanvasHostProvider = Context.Provider;
export const useDesignCanvasHost = () => useContext(Context);
