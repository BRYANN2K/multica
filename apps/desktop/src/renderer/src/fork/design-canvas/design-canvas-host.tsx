// Persistent host for up to 2 live design canvas `<webview>` guests.
//
// Mounted once at the top of the desktop shell (above routes, steps, tasks,
// and studios) so switching step, task, studio or view hides the webview
// (`opacity: 0`, `inert`, `pointer-events: none`) instead of unmounting or
// reloading it. When a 3rd canvas opens, the LRU entry unmounts and its last
// URL is restored if the person comes back.

import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  createSelectionTracker,
  type CanvasNameLookupResult,
  type FrameLookupResult,
} from "@multica/core/design-canvas";
import { useT } from "@multica/views/i18n";
import { DESIGN_CANVAS_PARTITION } from "@shared/design-canvas";
import { listen, type Webview } from "../browser/webview";
import {
  getCanvasTracker,
  getCanvasWebview,
  registerCanvasTracker,
  registerCanvasWebview,
  useDesignCanvasPoolStore,
  type CanvasSlotRect,
} from "./canvas-pool-store";

/** Chromium error code for an intentional/superseded navigation. */
const ERR_ABORTED = -3;

function LiveCanvasGuest({
  canvasUrl,
  initialUrl,
  active,
  slotRect,
  fallbackCanvasName,
}: {
  canvasUrl: string;
  initialUrl: string;
  active: boolean;
  slotRect: CanvasSlotRect | null;
  fallbackCanvasName?: string | null;
}) {
  const { t } = useT("factory");
  const [webview, setWebview] = useState<Webview | null>(null);
  const surfaceState = useDesignCanvasPoolStore((s) => s.surfaceStates[canvasUrl]);
  const recordUrl = useDesignCanvasPoolStore((s) => s.recordUrl);
  const updateSurfaceState = useDesignCanvasPoolStore((s) => s.updateSurfaceState);
  const updateSelection = useDesignCanvasPoolStore((s) => s.updateSelection);

  // Keep the initial src frozen for this live mount so React never reloads the webview.
  const frozenSrcRef = useRef(initialUrl);

  const plainLabelsRef = useRef({
    canvas: t(($) => $.view.canvas.plain_canvas),
    frame: t(($) => $.view.canvas.plain_frame),
    element: t(($) => $.view.canvas.plain_element),
  });
  plainLabelsRef.current = {
    canvas: t(($) => $.view.canvas.plain_canvas),
    frame: t(($) => $.view.canvas.plain_frame),
    element: t(($) => $.view.canvas.plain_element),
  };

  const fallbackNameRef = useRef(fallbackCanvasName);
  useEffect(() => {
    // A hidden canvas has no binding, so no name: it keeps the one it had.
    if (fallbackCanvasName === undefined) return;
    fallbackNameRef.current = fallbackCanvasName;
    getCanvasTracker(canvasUrl)?.setFallbackCanvasName(fallbackCanvasName);
  }, [canvasUrl, fallbackCanvasName]);

  useEffect(() => {
    const api = window.desktopAPI?.designCanvas;
    const tracker = createSelectionTracker({
      canvasUrl,
      fallbackCanvasName: fallbackNameRef.current,
      plainLabels: plainLabelsRef.current,
      readFrame: async (frameId, elementId, fresh): Promise<FrameLookupResult> => {
        if (!api) return { ok: false, kind: "other" };
        const res = await api.readFrame(canvasUrl, frameId, elementId, fresh);
        if (res.ok) return { ok: true, frame: res.frame, elementName: res.elementName };
        if (res.kind === "signed-out") return { ok: false, kind: "signed-out" };
        if (res.kind === "offline") return { ok: false, kind: "offline" };
        if (res.kind === "not-found") return { ok: false, kind: "not-found" };
        return { ok: false, kind: "other" };
      },
      readCanvasName: async (canvasId): Promise<CanvasNameLookupResult> => {
        if (!api) return { ok: false, kind: "other" };
        const res = await api.readCanvasName(canvasUrl, canvasId);
        if (res.ok) return { ok: true, name: res.name };
        if (res.kind === "signed-out") return { ok: false, kind: "signed-out" };
        if (res.kind === "offline") return { ok: false, kind: "offline" };
        return { ok: false, kind: "other" };
      },
      onChange: (snapshot) => {
        updateSelection(canvasUrl, snapshot);
        if (snapshot.signedOut) {
          updateSurfaceState(canvasUrl, { error: "signed-out" });
        }
      },
    });
    registerCanvasTracker(canvasUrl, tracker);
    return () => {
      tracker.dispose();
      registerCanvasTracker(canvasUrl, null);
    };
  }, [canvasUrl, updateSelection, updateSurfaceState]);

  useEffect(() => {
    registerCanvasWebview(canvasUrl, webview);
    if (!webview) return;

    // Chromium shows a page of its own after a failed load, which also gets ready.
    let failed = false;

    const handleUrl = (clearTransientError: boolean) => {
      let current = "";
      try {
        current = webview.getURL();
      } catch {
        return;
      }
      if (!current || current === "about:blank") return;
      recordUrl(canvasUrl, current);
      let canGoBack = false;
      let canGoForward = false;
      try {
        canGoBack = webview.canGoBack();
        canGoForward = webview.canGoForward();
      } catch {
        // Ignore before guest attaches.
      }
      updateSurfaceState(canvasUrl, {
        url: current,
        canGoBack,
        canGoForward,
        ...(clearTransientError ? { error: null, errorDetail: undefined } : {}),
      });
      // Notify the live selection tracker synchronously on every navigation / replaceState.
      getCanvasTracker(canvasUrl)?.onUrl(current);
    };

    const verifySession = () => {
      const api = window.desktopAPI?.designCanvas;
      if (!api) return;
      void api.checkSession(canvasUrl).then((res) => {
        if (!res.ok && res.kind === "signed-out") {
          updateSurfaceState(canvasUrl, { error: "signed-out" });
        } else if (res.ok) {
          const cur = useDesignCanvasPoolStore.getState().surfaceStates[canvasUrl];
          if (cur?.error === "signed-out") {
            updateSurfaceState(canvasUrl, { error: null, errorDetail: undefined, blockedUrl: undefined });
            getCanvasTracker(canvasUrl)?.refresh();
          }
        }
      });
    };

    // Signing in moves on without loading a page, and may not even change the address.
    const verifyIfSignedOut = () => {
      if (useDesignCanvasPoolStore.getState().surfaceStates[canvasUrl]?.error === "signed-out") verifySession();
    };
    const stopSession = window.desktopAPI?.designCanvas?.onSessionChanged(verifyIfSignedOut);

    const stop = listen(webview, {
      "dom-ready": () => {
        if (failed) return;
        handleUrl(true);
        verifySession();
      },
      "did-start-loading": () => {
        failed = false;
        updateSurfaceState(canvasUrl, { loading: true });
      },
      "did-stop-loading": () => {
        let canGoBack = false;
        let canGoForward = false;
        try {
          canGoBack = webview.canGoBack();
          canGoForward = webview.canGoForward();
        } catch {
          // Ignore.
        }
        updateSurfaceState(canvasUrl, { loading: false, canGoBack, canGoForward });
      },
      "did-navigate": () => {
        handleUrl(true);
        verifySession();
      },
      "did-navigate-in-page": () => {
        handleUrl(false);
        verifyIfSignedOut();
      },
      "did-fail-load": (event) => {
        if (!event.isMainFrame || event.errorCode === ERR_ABORTED) return;
        failed = true;
        updateSurfaceState(canvasUrl, {
          loading: false,
          error: "offline",
          errorDetail: event.errorDescription || undefined,
        });
      },
      "render-process-gone": () => {
        updateSurfaceState(canvasUrl, { loading: false, error: "crashed", errorDetail: undefined });
      },
    });

    return () => {
      stop();
      stopSession?.();
      registerCanvasWebview(canvasUrl, null);
    };
  }, [canvasUrl, webview, recordUrl, updateSurfaceState]);

  const blockedByOverlay = surfaceState?.error === "offline" || surfaceState?.error === "crashed";
  const visible = active && Boolean(slotRect) && !blockedByOverlay;

  // A hidden page must not keep the keyboard.
  useEffect(() => {
    if (!visible && webview && document.activeElement === webview) webview.blur();
  }, [visible, webview]);

  const style: CSSProperties = visible && slotRect
    ? {
        position: "fixed",
        left: slotRect.left,
        top: slotRect.top,
        width: slotRect.width,
        height: slotRect.height,
        opacity: 1,
        pointerEvents: "auto",
        visibility: "visible",
      }
    : {
        position: "fixed",
        left: 0,
        top: 0,
        width: slotRect?.width ?? 1024,
        height: slotRect?.height ?? 640,
        opacity: 0,
        pointerEvents: "none",
        visibility: "hidden",
      };

  return (
    <div
      data-slot="design-canvas-guest"
      data-canvas-url={canvasUrl}
      data-active={visible ? "true" : "false"}
      inert={!visible}
      style={style}
    >
      <webview
        ref={setWebview as never}
        src={frozenSrcRef.current}
        partition={DESIGN_CANVAS_PARTITION}
        {...({ allowpopups: "true" } as object)}
        style={{ display: "flex", width: "100%", height: "100%" }}
      />
    </div>
  );
}

/**
 * Mounts the live design canvas webviews in a fixed layer above the empty
 * canvas slot and below all modals/popovers (`z-10`).
 */
export function DesignCanvasHost() {
  const entries = useDesignCanvasPoolStore((s) => s.pool.entries);
  const activeCanvasUrl = useDesignCanvasPoolStore((s) => s.pool.activeCanvasUrl);
  const slotRect = useDesignCanvasPoolStore((s) => s.slotRect);
  const binding = useDesignCanvasPoolStore((s) => s.binding);

  // Forward main-process keyboard events (focus-out / reload) for the active canvas.
  useEffect(() => {
    const api = window.desktopAPI?.designCanvas;
    if (!api) return;
    const stopFocus = api.onFocusOut(() => {
      const current = useDesignCanvasPoolStore.getState().binding;
      current?.onFocusOut?.();
    });
    const stopReload = api.onReload(() => {
      const active = useDesignCanvasPoolStore.getState().pool.activeCanvasUrl;
      if (!active) return;
      getCanvasWebview(active)?.reload();
    });
    const stopBlocked = api.onBlocked(({ guestId, url }) => {
      const store = useDesignCanvasPoolStore.getState();
      for (const { canvasUrl } of store.pool.entries) {
        try {
          if (getCanvasWebview(canvasUrl)?.getWebContentsId() !== guestId) continue;
        } catch {
          continue; // Not attached yet, so not the one.
        }
        store.updateSurfaceState(canvasUrl, { blockedUrl: url });
      }
    });
    return () => {
      stopFocus();
      stopReload();
      stopBlocked();
    };
  }, []);

  if (entries.length === 0) return null;

  return (
    <div data-slot="design-canvas-host" className="pointer-events-none fixed inset-0 z-10">
      {entries.map((entry) => (
        <LiveCanvasGuest
          key={entry.canvasUrl}
          canvasUrl={entry.canvasUrl}
          initialUrl={entry.initialUrl}
          active={entry.canvasUrl === activeCanvasUrl}
          slotRect={entry.canvasUrl === activeCanvasUrl ? slotRect : null}
          fallbackCanvasName={entry.canvasUrl === binding?.canvasUrl ? binding.fallbackCanvasName : undefined}
        />
      ))}
    </div>
  );
}
