// The slot mounted inside `CanvasView` on desktop. Measures its own bounds so
// `DesignCanvasHost` positions the persistent `<webview>` right over it without
// ever unmounting or reloading when the user switches step, task, studio, or view.

import { useCallback, useEffect, useImperativeHandle, useRef } from "react";
import { normalizeCanvasUrl } from "@multica/core/design-canvas";
import { Button, buttonVariants } from "@multica/ui/components/ui/button";
import { CircleAlert, ExternalLink, Lock, RotateCw, WifiOff } from "@multica/ui/icons";
import { useT } from "@multica/views/i18n";
import type { DesignCanvasSurfaceProps } from "@multica/views/platform";
import {
  getCanvasTracker,
  getCanvasWebview,
  useDesignCanvasPoolStore,
  type CanvasSlotRect,
} from "./canvas-pool-store";

function measureSlot(element: HTMLElement | null): CanvasSlotRect | null {
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return null;
  return {
    left: Math.round(rect.left),
    top: Math.round(rect.top),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}

export function DesignCanvasSurface({
  canvasUrl,
  targetUrl,
  fallbackCanvasName,
  issueId,
  onSelectionChange,
  onSurfaceStateChange,
  onFocusOut,
  surfaceRef,
}: DesignCanvasSurfaceProps) {
  const { t } = useT("factory");
  const normalized = normalizeCanvasUrl(canvasUrl) ?? canvasUrl;
  const slotRef = useRef<HTMLDivElement>(null);

  const mountSlot = useDesignCanvasPoolStore((s) => s.mountSlot);
  const unmountSlot = useDesignCanvasPoolStore((s) => s.unmountSlot);
  const setSlotRect = useDesignCanvasPoolStore((s) => s.setSlotRect);
  const updateSurfaceState = useDesignCanvasPoolStore((s) => s.updateSurfaceState);
  const applyFrameUpdate = useDesignCanvasPoolStore((s) => s.applyFrameUpdate);
  const surfaceState = useDesignCanvasPoolStore((s) => s.surfaceStates[normalized]);
  const selection = useDesignCanvasPoolStore((s) => s.selections[normalized]);
  const lastUrl = useDesignCanvasPoolStore((s) => s.pool.lastUrlByCanvas[normalized]) ?? normalized;

  const callbacksRef = useRef({ onSelectionChange, onSurfaceStateChange, onFocusOut });
  callbacksRef.current = { onSelectionChange, onSurfaceStateChange, onFocusOut };

  useEffect(() => {
    mountSlot(
      {
        canvasUrl: normalized,
        issueId,
        fallbackCanvasName,
        onSelectionChange: (sel) => callbacksRef.current.onSelectionChange?.(sel),
        onSurfaceStateChange: (st) => callbacksRef.current.onSurfaceStateChange?.(st),
        onFocusOut: () => callbacksRef.current.onFocusOut?.(),
      },
      targetUrl,
    );
    return () => {
      unmountSlot(normalized, issueId);
    };
  }, [normalized, targetUrl, issueId, fallbackCanvasName, mountSlot, unmountSlot]);

  useEffect(() => {
    const update = () => setSlotRect(measureSlot(slotRef.current));
    update();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    if (observer && slotRef.current) observer.observe(slotRef.current);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [setSlotRect, surfaceState?.error, selection?.signedOut, surfaceState?.blockedUrl]);

  const reloadCanvas = useCallback(() => {
    const webview = getCanvasWebview(normalized);
    updateSurfaceState(normalized, { error: null, errorDetail: undefined, loading: true });
    if (!webview) return;
    try {
      const target = useDesignCanvasPoolStore.getState().pool.lastUrlByCanvas[normalized] ?? normalized;
      void webview.loadURL(target).catch(() => {
        try {
          webview.reload();
        } catch {
          // Ignore if guest is still restarting.
        }
      });
    } catch {
      // Ignore.
    }
  }, [normalized, updateSurfaceState]);

  const checkSignIn = useCallback(() => {
    const api = window.desktopAPI?.designCanvas;
    if (!api) return;
    void api.checkSession(normalized).then((res) => {
      if (res.ok) {
        updateSurfaceState(normalized, { error: null, errorDetail: undefined });
        getCanvasTracker(normalized)?.refresh();
      } else if (res.kind === "signed-out") {
        updateSurfaceState(normalized, { error: "signed-out" });
      }
    });
  }, [normalized, updateSurfaceState]);

  useImperativeHandle(
    surfaceRef,
    () => ({
      back: () => {
        const wv = getCanvasWebview(normalized);
        if (wv?.canGoBack()) wv.goBack();
      },
      forward: () => {
        const wv = getCanvasWebview(normalized);
        if (wv?.canGoForward()) wv.goForward();
      },
      reload: reloadCanvas,
      focusCanvas: () => {
        getCanvasWebview(normalized)?.focus();
      },
      checkSignIn,
      applyFrame: (frame) => applyFrameUpdate(normalized, frame),
    }),
    [normalized, applyFrameUpdate, reloadCanvas, checkSignIn],
  );

  const isSignedOut = surfaceState?.error === "signed-out" || Boolean(selection?.signedOut);
  const isOffline = surfaceState?.error === "offline";
  const isCrashed = surfaceState?.error === "crashed";

  const blockedUrl = surfaceState?.blockedUrl;
  const blockedHost = blockedUrl ? (URL.parse(blockedUrl)?.host ?? "") : "";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {blockedUrl && !isOffline && !isCrashed && (
        <div
          role="status"
          data-slot="canvas-blocked-notice"
          className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-muted px-3 py-1.5 text-caption text-foreground"
        >
          <span className="min-w-0 flex-1 wrap-anywhere">
            {isSignedOut
              ? t(($) => $.view.canvas.blocked_sign_in, { host: blockedHost })
              : t(($) => $.view.canvas.blocked_link, { host: blockedHost })}
          </span>
          {!isSignedOut && (
            <a
              className={buttonVariants({ variant: "outline", size: "xs" })}
              href={blockedUrl}
              target="_blank"
              rel="noreferrer noopener"
            >
              {t(($) => $.view.canvas.open_in_browser)}
              <ExternalLink aria-hidden className="size-3.5" />
            </a>
          )}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => updateSurfaceState(normalized, { blockedUrl: undefined })}
          >
            {t(($) => $.view.canvas.dismiss)}
          </Button>
        </div>
      )}
      {isSignedOut && !isOffline && !isCrashed && (
        <div
          role="status"
          data-slot="canvas-signed-out-banner"
          className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-warning/10 px-3 py-1.5 text-caption text-foreground"
        >
          <Lock aria-hidden className="size-3.5 shrink-0 text-warning" />
          <span className="min-w-0 flex-1">{t(($) => $.view.canvas.signed_out_banner)}</span>
          <Button type="button" variant="outline" size="xs" onClick={checkSignIn}>
            {t(($) => $.view.canvas.check_sign_in)}
          </Button>
          <Button type="button" variant="ghost" size="xs" onClick={reloadCanvas}>
            <RotateCw aria-hidden className="size-3.5" />
            {t(($) => $.view.preview.reload)}
          </Button>
        </div>
      )}

      <div
        ref={slotRef}
        data-design-canvas-slot={normalized}
        className="relative flex min-h-0 flex-1 flex-col bg-page-canvas"
      >
        {surfaceState?.loading && !isOffline && !isCrashed && (
          <div
            aria-hidden
            className="absolute inset-x-0 top-0 z-10 h-0.5 animate-pulse bg-brand motion-reduce:animate-none"
          />
        )}

        {isCrashed && (
          <div
            role="alert"
            data-slot="canvas-crashed-state"
            className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center"
          >
            <CircleAlert aria-hidden className="size-6 text-destructive" />
            <p className="text-body font-medium">{t(($) => $.view.canvas.crashed_title)}</p>
            <p className="max-w-96 text-caption text-muted-foreground">
              {t(($) => $.view.canvas.crashed_hint)}
            </p>
            <Button type="button" variant="outline" size="xs" onClick={reloadCanvas}>
              <RotateCw aria-hidden className="size-3.5" />
              {t(($) => $.view.canvas.reload_canvas)}
            </Button>
          </div>
        )}

        {isOffline && (
          <div
            role="alert"
            data-slot="canvas-offline-state"
            className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center"
          >
            <WifiOff aria-hidden className="size-6 text-muted-foreground" />
            <p className="text-body font-medium">{t(($) => $.view.canvas.offline_title)}</p>
            <p className="max-w-96 text-caption text-muted-foreground">
              {surfaceState.errorDetail || t(($) => $.view.canvas.offline_hint)}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button type="button" variant="outline" size="xs" onClick={reloadCanvas}>
                <RotateCw aria-hidden className="size-3.5" />
                {t(($) => $.view.retry)}
              </Button>
              <a
                className={buttonVariants({ variant: "ghost", size: "xs" })}
                href={lastUrl}
                target="_blank"
                rel="noreferrer noopener"
              >
                {t(($) => $.view.canvas.open_external)}
                <ExternalLink aria-hidden className="size-3.5" />
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
