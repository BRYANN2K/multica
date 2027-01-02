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
  DesignCanvasProvider,
  DesignCanvasSurface,
  useDesignCanvasPoolStore,
} from "./index";

const A = "https://canvas.example.com/c/alpha";
const B = "https://canvas.example.com/c/beta";
const C = "https://canvas.example.com/c/gamma";

let focusOutListener: (() => void) | null = null;
let reloadListener: (() => void) | null = null;
let sessionListener: (() => void) | null = null;
let blockedListener: Parameters<ForkDesignCanvasApi["onBlocked"]>[0] | null = null;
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
    blur: vi.fn(),
    getWebContentsId: () => 41,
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
    onSessionChanged: (listener) => {
      sessionListener = listener;
      return () => {
        sessionListener = null;
      };
    },
    onBlocked: (listener) => {
      blockedListener = listener;
      return () => {
        blockedListener = null;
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
  it("leaves the live canvases to the layout: the provider mounts none of its own", () => {
    act(() => useDesignCanvasPoolStore.getState().mountSlot({ canvasUrl: A, issueId: "i1" }));
    const { container } = render(<DesignCanvasProvider>page</DesignCanvasProvider>);
    expect(container.innerHTML).toBe("page");
  });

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

  const mountA = (props: { targetUrl?: string; fallbackCanvasName?: string } = {}) => {
    const onSelectionChange = vi.fn();
    const tree = (shown: boolean, url = A, more = props) =>
      wrap(
        <>
          <DesignCanvasHost />
          {shown && <DesignCanvasSurface canvasUrl={url} issueId="i1" onSelectionChange={onSelectionChange} {...more} />}
        </>,
      );
    const view = render(tree(true));
    const webview = view.container.querySelector("webview") as HTMLElement & { setMockUrl: (u: string) => void };
    const methods = attachWebviewMethods(webview, A);
    const fire = (name: string, data: object = {}) =>
      act(async () => {
        webview.dispatchEvent(Object.assign(new Event(name), data));
      });
    return { ...view, tree, webview, methods, fire, onSelectionChange };
  };

  it("drops the sign-in notice when the page signs in at the same address", async () => {
    mockDesignCanvasApi.checkSession = vi.fn(async () => ({ ok: false as const, kind: "signed-out" as const }));
    const { fire, unmount } = mountA();
    await fire("dom-ready");
    expect(await screen.findByText(/Sign in inside the canvas/i)).toBeDefined();
    const check = vi.fn(async () => ({ ok: true as const, user: { id: "u1", name: "Sam" } }));
    mockDesignCanvasApi.checkSession = check;
    await act(async () => sessionListener?.());
    expect(screen.queryByText(/Sign in inside the canvas/i)).toBeNull();
    // Signed in, another cookie asks nothing.
    await act(async () => sessionListener?.());
    expect(check).toHaveBeenCalledTimes(1);
    unmount();
    expect(sessionListener).toBeNull();
  });

  it("keeps the selection when the canvas is hidden and shown again under its setting's name", async () => {
    const { rerender, tree, webview, fire } = mountA({ fallbackCanvasName: "Shop screens" });
    webview.setMockUrl(`${A}?frame=f1`);
    await fire("did-navigate-in-page");
    rerender(tree(false));
    rerender(tree(true));
    const frame = { id: "f1", canvasId: "alpha", name: "Redrawn", width: 1, height: 1, updatedAt: 9, approval: null };
    act(() => useDesignCanvasPoolStore.getState().applyFrameUpdate(A, frame));
    expect(useDesignCanvasPoolStore.getState().selections[A]?.frame?.updatedAt).toBe(9);
  });

  it("stops asking for a sign-in once the person has signed in, and reads the selection again", async () => {
    let signedIn = false;
    mockDesignCanvasApi.checkSession = vi.fn(async () =>
      signedIn ? { ok: true as const, user: { id: "u", name: "Sam" } } : { ok: false as const, kind: "signed-out" as const },
    );
    const read = mockDesignCanvasApi.readFrame;
    mockDesignCanvasApi.readFrame = vi.fn(async (...args: Parameters<typeof read>) =>
      signedIn ? read(...args) : { ok: false as const, kind: "signed-out" as const },
    );
    const { webview, fire } = mountA();
    webview.setMockUrl(`${A}?frame=f1`);
    await fire("dom-ready");
    expect(screen.getByText(/Sign in inside the canvas/i)).toBeDefined();
    signedIn = true;
    await fire("did-navigate-in-page");
    await waitFor(() => expect(screen.queryByText(/Sign in inside the canvas/i)).toBeNull());
    expect(useDesignCanvasPoolStore.getState().selections[A]?.frame?.id).toBe("f1");
  });

  it("does not take the error page of a failed load for the canvas", async () => {
    const { fire } = mountA();
    await fire("did-start-loading");
    await fire("did-fail-load", { errorCode: -105, errorDescription: "", validatedURL: A, isMainFrame: true });
    await fire("dom-ready");
    expect(screen.getByText("The design canvas could not be reached.")).toBeDefined();
  });

  it("never loads a target outside the canvas", () => {
    const { rerender, tree, methods } = mountA();
    rerender(tree(true, A, { targetUrl: "https://other.example.net/c/alpha" }));
    rerender(tree(true, A, { targetUrl: "javascript:alert(1)" }));
    expect(methods.loadURL).not.toHaveBeenCalled();
    rerender(tree(true, A, { targetUrl: `${A}?frame=f3` }));
    expect(methods.loadURL).toHaveBeenCalledWith(`${A}?frame=f3`);
  });

  it("says when the page tried another site, and offers the browser only to a signed-in person", async () => {
    const { fire } = mountA();
    act(() => blockedListener?.({ guestId: 99, url: "https://docs.example.net/a" }));
    expect(screen.queryByText(/docs\.example\.net/)).toBeNull();
    act(() => blockedListener?.({ guestId: 41, url: "https://docs.example.net/a" }));
    expect(screen.getByText(/docs\.example\.net/)).toBeDefined();
    expect(screen.getByRole("link", { name: "Open in browser" }).getAttribute("href")).toBe("https://docs.example.net/a");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/docs\.example\.net/)).toBeNull();

    mockDesignCanvasApi.checkSession = vi.fn(async () => ({ ok: false as const, kind: "signed-out" as const }));
    await fire("dom-ready");
    act(() => blockedListener?.({ guestId: 41, url: "https://id.example.net/oauth" }));
    expect(screen.getByText(/id\.example\.net/).textContent).toMatch(/email and a password/);
    expect(screen.queryByRole("link", { name: "Open in browser" })).toBeNull();
  });

  it("keeps nothing of an evicted canvas but its address", async () => {
    const { rerender, tree, fire } = mountA();
    await fire("render-process-gone");
    rerender(tree(true, B));
    rerender(tree(true, C));
    expect(Object.keys(useDesignCanvasPoolStore.getState().surfaceStates)).toEqual([B, C]);
    rerender(tree(true, A));
    expect(screen.queryByText("The design canvas stopped unexpectedly.")).toBeNull();
  });
});
