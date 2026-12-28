/** The part of Electron's `<webview>` the browser uses. */
export interface Webview extends HTMLElement {
  loadURL: (url: string) => Promise<void>;
  getURL: () => string;
  getTitle: () => string;
  getWebContentsId: () => number;
  canGoBack: () => boolean;
  canGoForward: () => boolean;
  goBack: () => void;
  goForward: () => void;
  reload: () => void;
  reloadIgnoringCache: () => void;
  stop: () => void;
  setZoomFactor: (factor: number) => void;
  findInPage: (text: string, options?: { forward?: boolean; findNext?: boolean }) => number;
  stopFindInPage: (action: "clearSelection") => void;
  openDevTools: () => void;
  executeJavaScript: (code: string) => Promise<unknown>;
}

export interface WebviewEvents {
  "dom-ready": Event;
  "did-start-loading": Event;
  "did-stop-loading": Event;
  "did-navigate": Event;
  "did-navigate-in-page": Event;
  "page-title-updated": Event;
  "did-start-navigation": Event & { url?: string; isMainFrame?: boolean };
  "did-fail-load": Event & { errorCode: number; errorDescription: string; validatedURL: string; isMainFrame: boolean };
  "render-process-gone": Event;
  "console-message": Event & { message?: string };
  "found-in-page": Event & { result: { activeMatchOrdinal: number; matches: number } };
}

/** Listen to several webview events; returns what stops listening. */
export function listen(
  webview: Webview,
  handlers: { [K in keyof WebviewEvents]?: (event: WebviewEvents[K]) => void },
): () => void {
  const entries = Object.entries(handlers) as [string, EventListener][];
  for (const [name, handler] of entries) webview.addEventListener(name, handler);
  return () => {
    for (const [name, handler] of entries) webview.removeEventListener(name, handler);
  };
}

/**
 * Keep the keyboard where the person has it while an agent clicks in a page.
 * Chrome tells the window with a blur when it is in front, and with nothing
 * when it is not, so look again each time the agent's pointer moves.
 */
export function keepKeyboard(webview: Webview, tabId: string): () => void {
  let last: Element | null = document.activeElement === webview ? null : document.activeElement;
  const check = () => {
    if (document.activeElement !== webview) {
      last = document.activeElement;
    } else if (last instanceof HTMLElement && last.isConnected && last !== document.body) {
      last.focus({ preventScroll: true });
    } else {
      webview.blur();
    }
  };
  const afterBlur = () => queueMicrotask(check);
  window.addEventListener("blur", afterBlur);
  const stop = window.desktopAPI.forkWorkbench.onBrowserPointer((pointer) => {
    if (pointer.tabId === tabId) check();
  });
  return () => {
    window.removeEventListener("blur", afterBlur);
    stop();
  };
}
