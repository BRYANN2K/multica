// Connects the desktop main-process design canvas IPC bridge and persistent
// webview surface to `@multica/views`.

import type { ReactNode } from "react";
import {
  DesignCanvasHostProvider,
  type DesignCanvasHost as DesignCanvasHostBridge,
} from "@multica/views/platform";
import { DesignCanvasHost } from "./design-canvas-host";
import { DesignCanvasSurface } from "./design-canvas-surface";

const api = () => window.desktopAPI?.designCanvas;

export const DESKTOP_DESIGN_CANVAS_HOST: DesignCanvasHostBridge = {
  Surface: DesignCanvasSurface,
  checkSession: (canvasUrl) =>
    api()?.checkSession(canvasUrl) ?? Promise.resolve({ ok: false, kind: "offline" }),
  readCanvasName: (canvasUrl, canvasId, force) =>
    api()?.readCanvasName(canvasUrl, canvasId, force) ??
    Promise.resolve({ ok: false, kind: "offline" }),
  readCanvasFrames: (canvasUrl, canvasId, force) =>
    api()?.readCanvasFrames(canvasUrl, canvasId, force) ??
    Promise.resolve({ ok: false, kind: "offline" }),
  readFrame: (canvasUrl, frameId, elementId, force) =>
    api()?.readFrame(canvasUrl, frameId, elementId, force) ??
    Promise.resolve({ ok: false, kind: "offline" }),
  readThumbnail: (canvasUrl, frameId, force) =>
    api()?.readThumbnail(canvasUrl, frameId, force) ??
    Promise.resolve({ ok: false, kind: "offline" }),
  approveFrame: (req) =>
    api()?.approveFrame(req) ?? Promise.resolve({ ok: false, kind: "offline" }),
};

/** Provides the design canvas host bridge and mounts the persistent webview host. */
export function DesignCanvasProvider({ children }: { children: ReactNode }) {
  return (
    <DesignCanvasHostProvider value={DESKTOP_DESIGN_CANVAS_HOST}>
      {children}
      <DesignCanvasHost />
    </DesignCanvasHostProvider>
  );
}
