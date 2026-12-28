// Fork-only Orca-style Agent Browser Bridge for Multica Desktop.
//
// Exposes a 127.0.0.1-only Bearer-authenticated HTTP JSON API so local coding
// agents (Skippy, Burner, Claude, Codex) can drive Multica Desktop's visible
// browser tabs — create/list/close tabs, navigate, capture accessibility/DOM
// snapshots with @e1/@e2 refs, click, fill, type, keypress, hover, scroll,
// eval JS, wait, screenshot, inspect console/network logs, and read human DOM
// annotations left by a person in Multica Desktop.

import { BrowserWindow, ipcMain, session, webContents, type WebContents } from "electron";
import { randomBytes } from "node:crypto";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import http from "node:http";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { parseGrabReport } from "../shared/element-grab/parse-grab-report";
import { PREVIEW_PARTITION } from "./preview-capture";
import {
  FORK_BROWSER_CLOSE_TAB_EVENT,
  FORK_BROWSER_GET_LOGS,
  FORK_BROWSER_OPEN_TAB_EVENT,
  FORK_BROWSER_REGISTER_TAB,
  FORK_BROWSER_SYNC_ANNOTATIONS,
  FORK_BROWSER_UNREGISTER_TAB,
  type ForkBrowserConsoleEntry,
  type ForkBrowserNetworkEntry,
  type ForkBrowserTabAnnotation,
} from "../shared/fork-workbench";
import { handleTerminalBridgeRequest } from "./fork-terminal-bridge";

const BRIDGE_INFO_PATH = join(homedir(), ".multica", "browser-bridge.json");
const PREFERRED_PORT = 47891;
const MAX_LOG_ENTRIES = 200;

interface RegisteredBrowserTab {
  tabId: string;
  webContentsId: number;
  url: string;
  title: string;
  updatedAt: number;
}

const tabsById = new Map<string, RegisteredBrowserTab>();
const tabIdByWebContentsId = new Map<number, string>();
const consoleLogsByWc = new Map<number, ForkBrowserConsoleEntry[]>();
const networkLogsByWc = new Map<number, ForkBrowserNetworkEntry[]>();
const annotationsByTab = new Map<string, ForkBrowserTabAnnotation[]>();
const attachedWebContents = new Set<number>();
let activeBrowserTabId: string | null = null;
let mainWindowGetter: () => BrowserWindow | null = () => null;
let bridgeServer: http.Server | null = null;
let networkHookInstalled = false;

function pushRing<T>(map: Map<number, T[]>, wcId: number, entry: T): void {
  let list = map.get(wcId);
  if (!list) {
    list = [];
    map.set(wcId, list);
  }
  list.push(entry);
  if (list.length > MAX_LOG_ENTRIES) {
    list.splice(0, list.length - MAX_LOG_ENTRIES);
  }
}

/** Attach console/network capture to any preview webview guest. */
export function attachForkBrowserGuest(guest: WebContents): void {
  const wcId = guest.id;
  if (attachedWebContents.has(wcId)) return;
  attachedWebContents.add(wcId);

  guest.on("console-message", ({ level, message, lineNumber, sourceId }) => {
    // The annotate script reports to the host through the console.
    if (parseGrabReport(message)) return;
    pushRing(consoleLogsByWc, wcId, {
      level: level === "warning" ? "warn" : level,
      message: message.slice(0, 2000),
      source: sourceId,
      line: lineNumber,
      ts: Date.now(),
    });
  });

  guest.on("destroyed", () => {
    attachedWebContents.delete(wcId);
    consoleLogsByWc.delete(wcId);
    networkLogsByWc.delete(wcId);
    const tabId = tabIdByWebContentsId.get(wcId);
    if (tabId) {
      tabIdByWebContentsId.delete(wcId);
      const current = tabsById.get(tabId);
      if (current?.webContentsId === wcId) {
        tabsById.delete(tabId);
        if (activeBrowserTabId === tabId) activeBrowserTabId = null;
      }
    }
  });

  if (!networkHookInstalled) {
    networkHookInstalled = true;
    const ses = session.fromPartition(PREVIEW_PARTITION);
    ses.webRequest.onCompleted((details) => {
      if (typeof details.webContentsId !== "number") return;
      pushRing(networkLogsByWc, details.webContentsId, {
        method: details.method,
        url: details.url.slice(0, 1000),
        statusCode: details.statusCode,
        resourceType: details.resourceType,
        ts: Date.now(),
      });
    });
    ses.webRequest.onErrorOccurred((details) => {
      if (typeof details.webContentsId !== "number") return;
      pushRing(networkLogsByWc, details.webContentsId, {
        method: details.method,
        url: details.url.slice(0, 1000),
        statusCode: 0,
        resourceType: details.resourceType,
        error: details.error,
        ts: Date.now(),
      });
    });
  }
}

function resolveTarget(pageId?: string): { tab: RegisteredBrowserTab; guest: WebContents } | null {
  let tab: RegisteredBrowserTab | undefined;
  if (pageId) {
    tab = tabsById.get(pageId);
  } else if (activeBrowserTabId && tabsById.has(activeBrowserTabId)) {
    tab = tabsById.get(activeBrowserTabId);
  } else {
    // Most recently updated live tab
    const all = [...tabsById.values()].sort((a, b) => b.updatedAt - a.updatedAt);
    tab = all[0];
  }
  if (!tab) return null;
  const guest = webContents.fromId(tab.webContentsId);
  if (!guest || guest.isDestroyed()) {
    tabsById.delete(tab.tabId);
    return null;
  }
  tab.url = guest.getURL();
  tab.title = guest.getTitle();
  return { tab, guest };
}

function buildSnapshotScript(interactiveOnly: boolean): string {
  return `(() => {
    const INTERACTIVE = 'a[href],button,input,textarea,select,summary,[role="button"],[role="link"],[role="textbox"],[role="checkbox"],[role="radio"],[role="tab"],[role="menuitem"],[role="combobox"],[role="switch"],[contenteditable="true"],[tabindex]:not([tabindex="-1"])';
    const SEMANTIC = 'h1,h2,h3,h4,h5,h6,label,p,li,th,td,[role="heading"],[role="alert"],[role="status"],[role="dialog"],img[alt]';
    const selector = ${interactiveOnly ? "INTERACTIVE" : "INTERACTIVE + ',' + SEMANTIC"};
    document.querySelectorAll('[data-mc-ref]').forEach((el) => el.removeAttribute('data-mc-ref'));
    const nodes = Array.from(document.querySelectorAll(selector));
    const lines = [];
    let idx = 0;
    for (const el of nodes) {
      if (idx >= 300) break;
      const rect = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
      if (rect.width <= 0 || rect.height <= 0) continue;
      const isInteractive = el.matches(INTERACTIVE);
      const text = (el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('alt') || el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 120);
      if (!isInteractive && !text) continue;
      idx += 1;
      const ref = 'e' + idx;
      el.setAttribute('data-mc-ref', ref);
      const role = el.getAttribute('role') || el.tagName.toLowerCase();
      const extra = [];
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
        if (el.type && el.tagName === 'INPUT') extra.push('type=' + el.type);
        if (el.type !== 'password' && el.value) extra.push('value=' + JSON.stringify(String(el.value).slice(0, 60)));
        if ('checked' in el && (el.type === 'checkbox' || el.type === 'radio')) extra.push(el.checked ? 'checked' : 'unchecked');
      }
      if (el instanceof HTMLAnchorElement && el.getAttribute('href')) {
        extra.push('href=' + JSON.stringify(el.getAttribute('href').slice(0, 80)));
      }
      if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') extra.push('disabled');
      const suffix = extra.length ? ' ' + extra.join(' ') : '';
      lines.push('[' + ref + '] ' + role + (text ? ' ' + JSON.stringify(text) : '') + suffix);
    }
    return {
      url: location.href,
      title: document.title,
      count: lines.length,
      snapshot: lines.join('\\n'),
    };
  })()`;
}

function buildElementLookupExpr(target: string): string {
  const clean = target.trim();
  if (/^@?e\d+$/.test(clean)) {
    const ref = clean.startsWith("@") ? clean.slice(1) : clean;
    return `document.querySelector(${JSON.stringify(`[data-mc-ref="${ref}"]`)})`;
  }
  return `document.querySelector(${JSON.stringify(clean)})`;
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 2 * 1024 * 1024) throw new Error("Request body too large");
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const text = Buffer.concat(chunks).toString("utf-8").trim();
  if (!text) return {};
  return JSON.parse(text) as Record<string, unknown>;
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

async function handleBridgeRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const path = url.pathname;
  const body = req.method === "POST" ? await readJsonBody(req) : {};
  const pageId =
    (typeof body.page === "string" && body.page) ||
    url.searchParams.get("page") ||
    undefined;

  if (req.method === "GET" && path === "/health") {
    sendJson(res, 200, { ok: true, tabs: tabsById.size });
    return;
  }

  if (await handleTerminalBridgeRequest(req, res, url, body, sendJson)) {
    return;
  }

  if (req.method === "GET" && path === "/tabs") {
    const tabs = [...tabsById.values()]
      .map((t) => {
        const g = webContents.fromId(t.webContentsId);
        if (!g || g.isDestroyed()) return null;
        return {
          pageId: t.tabId,
          url: g.getURL() || t.url,
          title: g.getTitle() || t.title,
          active: t.tabId === activeBrowserTabId,
          annotationsCount: (annotationsByTab.get(t.tabId) ?? []).length,
        };
      })
      .filter(Boolean);
    sendJson(res, 200, { ok: true, tabs });
    return;
  }

  if (req.method === "POST" && path === "/tabs/create") {
    const targetUrl = typeof body.url === "string" ? body.url.trim() : "";
    if (targetUrl && !targetUrl.startsWith("http://") && !targetUrl.startsWith("https://")) {
      sendJson(res, 400, { ok: false, error: "URL must start with http:// or https://" });
      return;
    }
    const win = mainWindowGetter();
    if (!win || win.isDestroyed()) {
      sendJson(res, 503, { ok: false, error: "No active Multica Desktop window" });
      return;
    }
    const tabId = `browser-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
    win.webContents.send(FORK_BROWSER_OPEN_TAB_EVENT, { tabId, url: targetUrl });

    // Wait up to 8s for renderer webview to attach & register
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (tabsById.has(tabId)) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    const created = tabsById.get(tabId);
    sendJson(res, 200, {
      ok: true,
      pageId: tabId,
      ready: Boolean(created),
      url: created?.url || targetUrl,
    });
    return;
  }

  if (req.method === "POST" && path === "/tabs/close") {
    const target = resolveTarget(pageId);
    if (!target) {
      sendJson(res, 404, { ok: false, error: "No matching browser tab" });
      return;
    }
    const win = mainWindowGetter();
    if (win && !win.isDestroyed()) {
      win.webContents.send(FORK_BROWSER_CLOSE_TAB_EVENT, { tabId: target.tab.tabId });
    }
    tabsById.delete(target.tab.tabId);
    sendJson(res, 200, { ok: true, closedPageId: target.tab.tabId });
    return;
  }

  if (req.method === "GET" && path === "/tabs/annotations") {
    const target = resolveTarget(pageId);
    const key = pageId ?? target?.tab.tabId ?? activeBrowserTabId;
    if (!key) {
      sendJson(res, 200, { ok: true, pageId: null, annotations: [] });
      return;
    }
    const items = (annotationsByTab.get(key) ?? []).map((a) => ({
      ...a,
      hasScreenshot: Boolean(a.screenshotDataUrl),
      screenshotDataUrl: undefined,
    }));
    sendJson(res, 200, { ok: true, pageId: key, annotations: items });
    return;
  }

  const target = resolveTarget(pageId);
  if (!target) {
    sendJson(res, 404, {
      ok: false,
      error: "No open browser tab in Multica Desktop. Run `multica-browser tab create --url <url>` first.",
    });
    return;
  }
  const { tab, guest } = target;

  if (req.method === "POST" && path === "/goto") {
    const nextUrl = typeof body.url === "string" ? body.url.trim() : "";
    if (!nextUrl.startsWith("http://") && !nextUrl.startsWith("https://")) {
      sendJson(res, 400, { ok: false, error: "URL must start with http:// or https://" });
      return;
    }
    await guest.loadURL(nextUrl);
    tab.url = guest.getURL();
    tab.title = guest.getTitle();
    sendJson(res, 200, { ok: true, pageId: tab.tabId, url: tab.url, title: tab.title });
    return;
  }

  if (req.method === "POST" && path === "/back") {
    if (guest.navigationHistory.canGoBack()) guest.navigationHistory.goBack();
    sendJson(res, 200, { ok: true, pageId: tab.tabId, url: guest.getURL() });
    return;
  }

  if (req.method === "POST" && path === "/forward") {
    if (guest.navigationHistory.canGoForward()) guest.navigationHistory.goForward();
    sendJson(res, 200, { ok: true, pageId: tab.tabId, url: guest.getURL() });
    return;
  }

  if (req.method === "POST" && path === "/reload") {
    guest.reload();
    sendJson(res, 200, { ok: true, pageId: tab.tabId, url: guest.getURL() });
    return;
  }

  if (req.method === "POST" && path === "/snapshot") {
    const interactive = Boolean(body.interactive);
    const snap = await guest.executeJavaScript(buildSnapshotScript(interactive), true);
    sendJson(res, 200, { ok: true, pageId: tab.tabId, ...(snap as Record<string, unknown>) });
    return;
  }

  if (req.method === "POST" && path === "/click") {
    const elExpr = buildElementLookupExpr(String(body.element || body.selector || ""));
    const resClick = await guest.executeJavaScript(
      `(() => {
        const el = ${elExpr};
        if (!el) return { ok: false, error: "Element not found" };
        el.scrollIntoView({ block: "center", inline: "center" });
        el.focus?.();
        el.click();
        return { ok: true, tag: el.tagName.toLowerCase(), text: (el.innerText || el.textContent || "").trim().slice(0, 80) };
      })()`,
      true,
    );
    sendJson(res, 200, { pageId: tab.tabId, ...(resClick as Record<string, unknown>) });
    return;
  }

  if (req.method === "POST" && path === "/hover") {
    const elExpr = buildElementLookupExpr(String(body.element || body.selector || ""));
    const box = (await guest.executeJavaScript(
      `(() => {
        const el = ${elExpr};
        if (!el) return null;
        el.scrollIntoView({ block: "center", inline: "center" });
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`,
      true,
    )) as { x: number; y: number } | null;
    if (!box) {
      sendJson(res, 404, { ok: false, error: "Element not found" });
      return;
    }
    guest.sendInputEvent({ type: "mouseMove", x: box.x, y: box.y });
    sendJson(res, 200, { ok: true, pageId: tab.tabId, ...box });
    return;
  }

  if (req.method === "POST" && path === "/fill") {
    const elExpr = buildElementLookupExpr(String(body.element || body.selector || ""));
    const val = String(body.value ?? "");
    const resFill = await guest.executeJavaScript(
      `(() => {
        const el = ${elExpr};
        if (!el) return { ok: false, error: "Element not found" };
        el.scrollIntoView({ block: "center", inline: "center" });
        el.focus();
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
        if (setter && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
          setter.call(el, ${JSON.stringify(val)});
        } else if ("value" in el) {
          el.value = ${JSON.stringify(val)};
        } else {
          el.textContent = ${JSON.stringify(val)};
        }
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return { ok: true, tag: el.tagName.toLowerCase() };
      })()`,
      true,
    );
    sendJson(res, 200, { pageId: tab.tabId, ...(resFill as Record<string, unknown>) });
    return;
  }

  if (req.method === "POST" && path === "/type") {
    const text = String(body.input ?? "");
    for (const ch of text) {
      guest.sendInputEvent({ type: "char", keyCode: ch });
    }
    sendJson(res, 200, { ok: true, pageId: tab.tabId, length: text.length });
    return;
  }

  if (req.method === "POST" && path === "/keypress") {
    const key = String(body.key ?? "Enter");
    guest.sendInputEvent({ type: "keyDown", keyCode: key });
    guest.sendInputEvent({ type: "keyUp", keyCode: key });
    sendJson(res, 200, { ok: true, pageId: tab.tabId, key });
    return;
  }

  if (req.method === "POST" && path === "/scroll") {
    const dir = String(body.direction ?? "down");
    const amount = Number(body.amount) || 500;
    const dy = dir === "up" ? -amount : amount;
    await guest.executeJavaScript(`window.scrollBy({ top: ${dy}, behavior: "instant" })`, true);
    sendJson(res, 200, { ok: true, pageId: tab.tabId, dy });
    return;
  }

  if (req.method === "POST" && path === "/eval") {
    const expression = String(body.expression ?? "");
    const value = await guest.executeJavaScript(expression, true);
    sendJson(res, 200, { ok: true, pageId: tab.tabId, value });
    return;
  }

  if (req.method === "POST" && path === "/wait") {
    const timeoutMs = Math.min(Number(body.timeout) || 10_000, 30_000);
    const selector = typeof body.selector === "string" ? body.selector : "";
    const text = typeof body.text === "string" ? body.text : "";
    const ms = Number(body.ms) || 0;
    if (ms > 0) {
      await new Promise((r) => setTimeout(r, Math.min(ms, 30_000)));
      sendJson(res, 200, { ok: true, pageId: tab.tabId, waitedMs: ms });
      return;
    }
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const matched = await guest.executeJavaScript(
        selector
          ? `Boolean(document.querySelector(${JSON.stringify(selector)}))`
          : text
            ? `Boolean((document.body?.innerText || "").includes(${JSON.stringify(text)}))`
            : `document.readyState === "complete"`,
        true,
      );
      if (matched) {
        sendJson(res, 200, { ok: true, pageId: tab.tabId, matched: true });
        return;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    sendJson(res, 408, { ok: false, error: "Timed out waiting for condition" });
    return;
  }

  if (req.method === "POST" && path === "/screenshot") {
    const image = await guest.capturePage();
    const outDir = join(tmpdir(), "multica-browser-shots");
    await mkdir(outDir, { recursive: true });
    const outPath =
      typeof body.out === "string" && body.out.trim()
        ? body.out.trim()
        : join(outDir, `shot-${Date.now()}.png`);
    await writeFile(outPath, image.toPNG());
    const size = image.getSize();
    sendJson(res, 200, {
      ok: true,
      pageId: tab.tabId,
      path: outPath,
      width: size.width,
      height: size.height,
      url: guest.getURL(),
      title: guest.getTitle(),
    });
    return;
  }

  if (req.method === "GET" && path === "/console") {
    const limit = Number(url.searchParams.get("limit")) || 50;
    const entries = (consoleLogsByWc.get(guest.id) ?? []).slice(-limit);
    sendJson(res, 200, { ok: true, pageId: tab.tabId, entries });
    return;
  }

  if (req.method === "GET" && path === "/network") {
    const limit = Number(url.searchParams.get("limit")) || 50;
    const entries = (networkLogsByWc.get(guest.id) ?? []).slice(-limit);
    sendJson(res, 200, { ok: true, pageId: tab.tabId, entries });
    return;
  }

  sendJson(res, 404, { ok: false, error: `Unknown bridge route: ${req.method} ${path}` });
}

export function setupForkBrowserBridge(getWindow: () => BrowserWindow | null): void {
  mainWindowGetter = getWindow;

  ipcMain.handle(
    FORK_BROWSER_REGISTER_TAB,
    (
      _event,
      payload: { tabId: string; webContentsId: number; url?: string; title?: string; active?: boolean },
    ) => {
      if (!payload?.tabId || !payload.webContentsId) return { ok: false };
      const guest = webContents.fromId(payload.webContentsId);
      if (guest && !guest.isDestroyed()) {
        attachForkBrowserGuest(guest);
      }
      tabsById.set(payload.tabId, {
        tabId: payload.tabId,
        webContentsId: payload.webContentsId,
        url: payload.url ?? guest?.getURL() ?? "",
        title: payload.title ?? guest?.getTitle() ?? "",
        updatedAt: Date.now(),
      });
      tabIdByWebContentsId.set(payload.webContentsId, payload.tabId);
      if (payload.active !== false) {
        activeBrowserTabId = payload.tabId;
      }
      return { ok: true };
    },
  );

  ipcMain.handle(FORK_BROWSER_UNREGISTER_TAB, (_event, tabId: string) => {
    const existing = tabsById.get(tabId);
    if (existing) {
      tabIdByWebContentsId.delete(existing.webContentsId);
      tabsById.delete(tabId);
    }
    annotationsByTab.delete(tabId);
    if (activeBrowserTabId === tabId) activeBrowserTabId = null;
    return { ok: true };
  });

  ipcMain.handle(
    FORK_BROWSER_SYNC_ANNOTATIONS,
    (_event, payload: { tabId: string; annotations: ForkBrowserTabAnnotation[] }) => {
      if (!payload?.tabId) return { ok: false };
      annotationsByTab.set(payload.tabId, payload.annotations ?? []);
      return { ok: true };
    },
  );

  ipcMain.handle(FORK_BROWSER_GET_LOGS, (_event, webContentsId: number) => ({
    console: consoleLogsByWc.get(webContentsId) ?? [],
    network: networkLogsByWc.get(webContentsId) ?? [],
  }));

  if (bridgeServer) return;
  const token = randomBytes(32).toString("hex");

  const server = http.createServer((req, res) => {
    const auth = req.headers.authorization || "";
    if (auth !== `Bearer ${token}`) {
      sendJson(res, 401, { ok: false, error: "Unauthorized" });
      return;
    }
    void handleBridgeRequest(req, res).catch((err) => {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
    });
  });

  const persistInfo = async () => {
    const addr = server.address();
    if (!addr || typeof addr === "string") return;
    await mkdir(join(homedir(), ".multica"), { recursive: true });
    await writeFile(
      BRIDGE_INFO_PATH,
      JSON.stringify({ port: addr.port, token, pid: process.pid, updatedAt: new Date().toISOString() }, null, 2) + "\n",
      { mode: 0o600 },
    );
    await chmod(BRIDGE_INFO_PATH, 0o600);
  };

  server.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      server.listen(0, "127.0.0.1", () => {
        void persistInfo();
      });
    }
  });

  server.listen(PREFERRED_PORT, "127.0.0.1", () => {
    void persistInfo();
  });

  bridgeServer = server;
}
