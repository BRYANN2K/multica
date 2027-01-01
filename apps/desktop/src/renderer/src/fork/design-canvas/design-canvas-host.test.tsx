// @vitest-environment jsdom
import { createRef } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@multica/core/i18n/react";
import { RESOURCES } from "@multica/views/locales";
import type { DesignCanvasSurfaceHandle } from "@multica/views/platform";
import { DESIGN_CANVAS_PARTITION, type ForkDesignCanvasApi } from "@shared/design-canvas";
import {
  DesignCanvasHost,
  DesignCanvasSurface,
  useDesignCanvasPoolStore,
} from "./index";

const A = "https://canvas.example.com/c/alpha";
const B = "https://canvas.example.com/c/beta";
const C = "https://canvas.example.com/c/gamma";

let focusOutListener: (() => void) | null = null;
let reloadListener: (() => void) | null = null;
let mockDesignCanvasApi: ForkDesignCanvasApi;

function attachWebviewMethods(el: HTMLElement, initialUrl: string) {
  let url = initialUrl;
  const focus = vi.fn();
  const reload = vi.fn();
  const loadURL = vi.fn(async (next: string) => {
    url = next;
  });
  Object.assign(el, {
    getURL: () => url,
    setMockUrl: (next: string) => {
      url = next;
    },
    canGoBack: () => false,
    canGoForward: () => false,
    goBack: vi.fn(),
    goForward: vi.fn(),
    reload,
    loadURL,
    focus,
  });
  return { focus, reload, loadURL };
}

function wrap(node: React.ReactNode) {
  return (
    <I18nProvider locale="en" resources={{ en: RESOURCES.en }}>
      {node}
    </I18nProvider>
  );
}

beforeEach(() => {
  focusOutListener = null;
  reloadListener = null;
  useDesignCanvasPoolStore.getState().reset();
  mockDesignCanvasApi = {
    checkSession: vi.fn(async () => ({ ok: true as const, user: { id: "u1", name: "Sam" } })),
    readCanvasName: vi.fn(async () => ({ ok: true as const, name: "Studio Canvas" })),
    readCanvasFrames: vi.fn(async () => ({
      ok: true as const,
      overview: { id: "alpha", name: "Studio Canvas", role: "edit", frames: [], frameStatuses: [] },
    })),
    readFrame: vi.fn(async (_url, frameId) => ({
      ok: true as const,
      frame: {
        id: frameId,
        canvasId: "alpha",
        name: `Frame ${frameId}`,
        width: 1440,
        height: 900,
        updatedAt: 1000,
        approval: null,
      },
      elementName: null,
    })),
    readThumbnail: vi.fn(async () => ({ ok: true as const, dataUrl: "data:image/png;base64,AA==" })),
    approveFrame: vi.fn(async () => ({
      ok: true as const,
      frame: { id: "f1", canvasId: "alpha", name: "F1", width: 100, height: 100, updatedAt: 2000, approval: null },
    })),
    onFocusOut: (listener) => {
      focusOutListener = listener;
      return () => {
        focusOutListener = null;
      };
    },
    onReload: (listener) => {
      reloadListener = listener;
      return () => {
        reloadListener = null;
      };
    },
  };
  (window as unknown as { desktopAPI: { designCanvas: ForkDesignCanvasApi } }).desktopAPI = {
    designCanvas: mockDesignCanvasApi,
  };
});

afterEach(() => {
  cleanup();
  useDesignCanvasPoolStore.getState().reset();
});

describe("DesignCanvasHost and DesignCanvasSurface", () => {
  it("hides without unmounting across view changes, caps at 2 live canvases, and restores evicted last URL", () => {
    const { container, rerender } = render(
      wrap(
        <>
          <DesignCanvasHost />
          <DesignCanvasSurface canvasUrl={A} issueId="i1" />
        </>,
      ),
    );

    const webviewA = container.querySelector(`webview[src="${A}"]`) as HTMLElement & {
      setMockUrl: (u: string) => void;
    };
    expect(webviewA).toBeTruthy();
    expect(webviewA.getAttribute("partition")).toBe(DESIGN_CANVAS_PARTITION);
    attachWebviewMethods(webviewA, A);

    // Navigate in-page on A.
    act(() => {
      webviewA.setMockUrl(`${A}?frame=f1&element=e2`);
      webviewA.dispatchEvent(new Event("did-navigate-in-page"));
    });

    // Switch away to another view (surface unmounts): webview A stays mounted, hidden & inert!
    rerender(wrap(<DesignCanvasHost />));
    const stillA = container.querySelector("webview");
    expect(stillA).toBe(webviewA);
    expect(container.querySelector(`[data-canvas-url="${A}"]`)?.getAttribute("data-active")).toBe("false");

    // Mount canvas B -> both A and B live (2 total).
    rerender(
      wrap(
        <>
          <DesignCanvasHost />
          <DesignCanvasSurface canvasUrl={B} issueId="i2" />
        </>,
      ),
    );
    expect(container.querySelectorAll("webview")).toHaveLength(2);

    // Mount canvas C -> A (LRU) is evicted, leaving B and C (still max 2).
    rerender(
      wrap(
        <>
          <DesignCanvasHost />
          <DesignCanvasSurface canvasUrl={C} issueId="i3" />
        </>,
      ),
    );
    const urlsAfterC = Array.from(container.querySelectorAll("[data-canvas-url]")).map((el) =>
      el.getAttribute("data-canvas-url"),
    );
    expect(urlsAfterC).toEqual([B, C]);

    // Come back to A -> B (now LRU) is evicted and A opens at its remembered last URL!
    rerender(
      wrap(
        <>
          <DesignCanvasHost />
          <DesignCanvasSurface canvasUrl={A} issueId="i1" />
        </>,
      ),
    );
    const restoredA = container.querySelector(`[data-canvas-url="${A}"] webview`);
    expect(restoredA?.getAttribute("src")).toBe(`${A}?frame=f1&element=e2`);
    expect(container.querySelectorAll("webview")).toHaveLength(2);
  });

  it("renders signed-out banner, offline state, and crashed state with recovery actions", async () => {
    mockDesignCanvasApi.checkSession = vi.fn(async () => ({ ok: false as const, kind: "signed-out" as const }));
    const { container } = render(
      wrap(
        <>
          <DesignCanvasHost />
          <DesignCanvasSurface canvasUrl={A} issueId="i1" />
        </>,
      ),
    );
    const webviewA = container.querySelector("webview") as HTMLElement;
    const methods = attachWebviewMethods(webviewA, A);

    // Trigger dom-ready -> checkSession returns 401 -> signed-out banner appears.
    act(() => {
      webviewA.dispatchEvent(new Event("dom-ready"));
    });
    expect(await screen.findByText(/Sign in inside the canvas/i)).toBeDefined();

    // Trigger offline did-fail-load -> plain offline state with Try again.
    act(() => {
      const ev = Object.assign(new Event("did-fail-load"), {
        errorCode: -106,
        errorDescription: "ERR_INTERNET_DISCONNECTED",
        validatedURL: A,
        isMainFrame: true,
      });
      webviewA.dispatchEvent(ev);
    });
    expect(await screen.findByText("The design canvas could not be reached.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(methods.loadURL).toHaveBeenCalled();

    // Trigger crash render-process-gone -> plain crashed state with Reload canvas.
    act(() => {
      webviewA.dispatchEvent(new Event("render-process-gone"));
    });
    expect(await screen.findByText("The design canvas stopped unexpectedly.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Reload canvas" }));
    expect(methods.loadURL).toHaveBeenCalledTimes(2);
  });

  it("moves keyboard focus into the webview and back out on main focus-out event", async () => {
    const surfaceRef = createRef<DesignCanvasSurfaceHandle>();
    const onFocusOut = vi.fn();

    const { container } = render(
      wrap(
        <>
          <DesignCanvasHost />
          <DesignCanvasSurface
            canvasUrl={A}
            issueId="i1"
            surfaceRef={surfaceRef}
            onFocusOut={onFocusOut}
          />
        </>,
      ),
    );
    const webviewA = container.querySelector("webview") as HTMLElement;
    const methods = attachWebviewMethods(webviewA, A);

    // Focus into the webview via handle.
    surfaceRef.current?.focusCanvas();
    expect(methods.focus).toHaveBeenCalledTimes(1);

    // Main process sends focus-out event (F6 / Alt+Escape) -> host callback restores focus.
    expect(focusOutListener).toBeTypeOf("function");
    act(() => {
      focusOutListener?.();
    });
    expect(onFocusOut).toHaveBeenCalledTimes(1);

    // Main process reload shortcut reloads the active webview.
    act(() => {
      reloadListener?.();
    });
    await waitFor(() => expect(methods.reload).toHaveBeenCalledTimes(1));
  });
});
