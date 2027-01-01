// The agent bridge: an HTTP JSON API on 127.0.0.1, behind a token only this
// user can read, that lets agents running on this machine use the tabs of the
// workbench. `multica-browser` and `multica-terminal` are its clients.

import { app, BrowserWindow, ipcMain, webContents, type WebContents } from "electron";
import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  FORK_BROWSER_CLOSE_TAB_EVENT,
  FORK_BROWSER_DRIVER_EVENT,
  FORK_BROWSER_GET_LOGS,
  FORK_BROWSER_HOLD,
  FORK_BROWSER_OPEN_TAB_EVENT,
  FORK_BROWSER_POINTER_EVENT,
  FORK_BROWSER_READ_ANNOTATIONS,
  FORK_BROWSER_REGISTER_TAB,
  FORK_BROWSER_SYNC_ANNOTATIONS,
  FORK_BROWSER_UNREGISTER_TAB,
  FORK_BROWSER_VIEWPORT_EVENT,
  type ForkBrowserLogsResult,
  type ForkBrowserRegistration,
  type ForkBrowserTabAnnotation,
} from "../shared/fork-workbench";
import { isSafeExternalHttpUrl } from "./external-url";
import { isDesignCanvasGuest } from "./fork/design-canvas-guest";
import { forkSettings } from "./fork-settings";
import { handleTerminalBridgeRequest } from "./fork-terminal-bridge";
import { PageDrivers, type PageCaller } from "./fork/browser-drivers";
import { pageLogs, pageProblems, watchPage } from "./fork/browser-logs";
import { BrowserNotes } from "./fork/browser-notes";
import { AgentPage, PageError, type PagePoint } from "./fork/browser-page";
import { holdDialogs } from "./fork/page-front";

const BRIDGE_INFO_PATH = join(homedir(), ".multica", "browser-bridge.json");
const PREFERRED_PORT = 47891;
const LOAD_MS = 20_000;

interface BrowserTab {
  tabId: string;
  guest: WebContents;
  page: AgentPage;
}

type Body = Record<string, unknown>;

const tabs = new Map<string, BrowserTab>();
const annotationsByTab = new Map<string, ForkBrowserTabAnnotation[]>();
let frontTabId: string | null = null;
let bridgeServer: http.Server | null = null;
let getMainWindow: () => BrowserWindow | null = () => null;

function tellWindow(channel: string, payload: unknown): boolean {
  const window = getMainWindow();
  if (!window || window.isDestroyed()) return false;
  window.webContents.send(channel, payload);
  return true;
}

const drivers = new PageDrivers((tabId, driver) => {
  // Held or left alone, the page is a person's again, dialogs included.
  if (!driver || driver.held) tabs.get(tabId)?.page.giveBack();
  tellWindow(FORK_BROWSER_DRIVER_EVENT, { tabId, driver });
});

/** Keep the logs of any page shown in the app, and the page behind the person's work. */
export function attachForkBrowserGuest(guest: WebContents): void {
  watchPage(guest);
  holdDialogs(guest);
}

function register({ tabId, webContentsId, active }: ForkBrowserRegistration): boolean {
  const guest = webContents.fromId(webContentsId);
  if (!tabId || !guest || guest.isDestroyed() || isDesignCanvasGuest(guest)) return false;
  if (tabs.get(tabId)?.guest !== guest) {
    watchPage(guest);
    const page = new AgentPage(guest, (point, pressed) =>
      tellWindow(FORK_BROWSER_POINTER_EVENT, { tabId, ...point, pressed }),
    );
    tabs.set(tabId, { tabId, guest, page });
    guest.once("destroyed", () => {
      page.rest();
      if (tabs.get(tabId)?.guest === guest) forget(tabId);
    });
  }
  if (active) frontTabId = tabId;
  // An agent's page is in its hands from the start, not from its first action.
  if (drivers.callerOf(tabId)) void tabs.get(tabId)!.page.take().catch(() => {});
  return true;
}

function forget(tabId: string): void {
  tabs.get(tabId)?.page.rest();
  tabs.delete(tabId);
  drivers.forget(tabId);
  annotationsByTab.delete(tabId);
  if (frontTabId === tabId) frontTabId = null;
}

function closeTab(tabId: string): void {
  tellWindow(FORK_BROWSER_CLOSE_TAB_EVENT, { tabId });
  forget(tabId);
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Ask again and again until it is true. False when time runs out. */
async function until(test: () => boolean | Promise<boolean>, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (!(await test())) {
    if (Date.now() >= deadline) return false;
    await pause(100);
  }
  return true;
}

function webAddress(value: unknown): string {
  const url = text(value);
  if (!/^https?:\/\//.test(url)) throw new PageError(400, "URL must start with http:// or https://");
  return url;
}

function pointIn(body: Body, x = "x", y = "y"): PagePoint | null {
  if (body[x] === undefined || body[x] === null) return null;
  const point = { x: Number(body[x]), y: Number(body[y]) };
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new PageError(400, "Give both x and y, in pixels");
  return point;
}

function elementIn(body: Body, field = "element"): string {
  const element = text(body[field]) || (field === "element" ? text(body.selector) : "");
  if (!element) throw new PageError(400, `Say which element with \`${field}\``);
  return element;
}

/**
 * The page a request is about. An agent that names none gets the one it used
 * last, never the one a person happens to be looking at.
 */
function targetOf(pageId: string, { agent, run }: PageCaller): BrowserTab {
  const tab = tabs.get(pageId || (agent ? drivers.pageOf(run) : frontTabId) || "");
  if (tab && !tab.guest.isDestroyed()) return tab;
  throw new PageError(
    404,
    pageId
      ? "This page is not open. Someone may have closed it. `multica-browser tab list` shows the others."
      : "You have no page open. Run `multica-browser tab create --url <url>` first.",
  );
}

const HELD =
  "A person has taken this page. Leave it alone. Wait with `multica-browser wait --control --page <id>`, then take a new snapshot.";

const newTabId = () => `browser-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;

async function openTab(body: Body, caller: PageCaller): Promise<Body> {
  const url = text(body.url) && webAddress(body.url);
  const tabId = newTabId();
  drivers.opened(tabId, caller);
  if (!tellWindow(FORK_BROWSER_OPEN_TAB_EVENT, { tabId, url, agent: body.show ? "" : caller.agent })) {
    drivers.forget(tabId);
    throw new PageError(503, "Multica Desktop has no window open");
  }
  // A tab without an address shows a start page; there is nothing to wait for.
  if (!url) return { pageId: tabId, ready: false, url };
  if (!(await until(() => tabs.has(tabId), 10_000))) throw new PageError(504, "Multica Desktop did not show the page in time");
  const { guest } = tabs.get(tabId)!;
  await until(() => !guest.isLoading(), LOAD_MS);
  try {
    failIfNotLoaded(guest);
  } catch (error) {
    // The agent never learns this page's ID, so nobody would close it.
    if (caller.agent) closeTab(tabId);
    throw error;
  }
  return { pageId: tabId, ready: true, url: guest.getURL(), title: guest.getTitle() };
}

/**
 * What an agent's click opens becomes its page, in the background like the one
 * it came from. A window without an address stays shut: it would be a real one,
 * in front of everything. False when a person has the page.
 */
export function openPageForAgent(guest: WebContents, url: string): boolean {
  const from = [...tabs.values()].find((tab) => tab.guest === guest)?.tabId;
  const caller = from ? drivers.callerOf(from) : null;
  if (!caller) return false;
  if (!isSafeExternalHttpUrl(url)) return true;
  const tabId = newTabId();
  drivers.opened(tabId, caller);
  tellWindow(FORK_BROWSER_OPEN_TAB_EVENT, { tabId, url, agent: caller.agent });
  return true;
}

function failIfNotLoaded(guest: WebContents): void {
  const { loadError } = pageLogs(guest.id);
  if (loadError) throw new PageError(502, `The page did not load: ${loadError}. Is the server running?`);
}

async function load(guest: WebContents, start: () => void): Promise<void> {
  start();
  await pause(50);
  await until(() => !guest.isLoading(), LOAD_MS);
  failIfNotLoaded(guest);
}

async function resizePage({ tabId, page }: BrowserTab, body: Body): Promise<Body> {
  const width = Math.round(Number(body.width));
  const height = Math.round(Number(body.height));
  const fill = body.fill === true;
  if (!fill && !(width >= 200 && width <= 3840 && height >= 200 && height <= 4000)) {
    throw new PageError(400, "Use a width from 200 to 3840 and a height from 200 to 4000");
  }
  tellWindow(FORK_BROWSER_VIEWPORT_EVENT, { tabId, size: fill ? null : [width, height] });
  let size = [0, 0];
  const read = async () => (size = (await page.evaluate<number[]>("[innerWidth, innerHeight]")) ?? size);
  if (fill) await pause(300);
  await read();
  if (!fill && !(await until(async () => (await read())[0] === width && size[1] === height, 3000))) {
    throw new PageError(504, `The page stayed at ${size.join(" × ")}`);
  }
  return { width: size[0], height: size[1] };
}

async function waitOn({ tabId, guest, page }: BrowserTab, body: Body, caller: PageCaller): Promise<Body> {
  const timeout = Math.min(Number(body.timeout) || 10_000, 60_000);
  const ms = Math.min(Number(body.ms) || 0, 30_000);
  if (body.control === true) {
    if (await until(() => !drivers.isHeld(tabId), timeout)) return { matched: true };
    throw new PageError(408, "The person still has the page. Wait again.");
  }
  if (!drivers.use(tabId, caller)) throw new PageError(423, HELD);
  if (ms > 0) {
    await pause(ms);
    return { waitedMs: ms };
  }
  const { selector, text: words, url, expression, gone } = body;
  const found = text(selector)
    ? `Boolean(document.querySelector(${JSON.stringify(text(selector))}))`
    : text(words)
      ? `(document.body?.innerText || "").includes(${JSON.stringify(text(words))})`
      : text(expression)
        ? `(async () => Boolean(await (${text(expression)})))()`
        : "";
  const matched = await until(async () => {
    if (text(url)) return guest.getURL().includes(text(url));
    if (!found) return !guest.isLoading();
    return (await page.evaluate<boolean>(found)) !== (gone === true);
  }, timeout);
  if (!matched) throw new PageError(408, "Timed out. Take a screenshot to see where the page is.");
  return { matched: true, url: guest.getURL() };
}

/** What an agent can do on a page, once the page is known to be free. */
const ACTIONS: Record<string, (tab: BrowserTab, body: Body) => Promise<Body | null | void>> = {
  "/goto": async ({ guest }, body) => {
    const url = webAddress(body.url);
    await load(guest, () => void guest.loadURL(url).catch(() => {}));
  },
  "/back": ({ guest }) => load(guest, () => guest.navigationHistory.canGoBack() && guest.navigationHistory.goBack()),
  "/forward": ({ guest }) =>
    load(guest, () => guest.navigationHistory.canGoForward() && guest.navigationHistory.goForward()),
  "/reload": ({ guest }) => load(guest, () => guest.reload()),
  "/snapshot": ({ page }, body) => page.snapshot(Boolean(body.interactive)),
  "/get": ({ page }, body) => page.describe(elementIn(body)),
  "/audit": async ({ guest, page }) => ({ ...(await page.audit()), ...pageProblems(guest.id) }),

  "/click": ({ page }, body) => page.click(elementIn(body), body.double ? 2 : 1),
  "/check": ({ page }, body) => page.check(elementIn(body), body.checked !== false),
  "/hover": ({ page }, body) => page.hover(elementIn(body)),
  "/drag": ({ page }, body) =>
    page.dragTo(
      pointIn(body, "fromX", "fromY") ?? elementIn(body, "from"),
      pointIn(body, "toX", "toY") ?? elementIn(body, "to"),
    ),
  "/mouse": async ({ page }, body) => ({ ...(await page.pointer(text(body.action), pointIn(body), Number(body.dy) || 0)) }),
  "/fill": ({ page }, body) => page.fill(elementIn(body), String(body.value ?? "")),
  "/type": async ({ page }, body) => {
    const input = String(body.input ?? "");
    await page.type(input);
    return { length: input.length };
  },
  "/keypress": ({ page }, body) => page.press(String(body.key ?? "Enter")),
  "/upload": ({ page }, body) =>
    page.upload(elementIn(body), Array.isArray(body.files) ? body.files.filter((file) => typeof file === "string") : []),
  "/scroll": async ({ page }, body) => {
    if (text(body.element)) return page.hover(text(body.element));
    const dy = (Number(body.amount) || 500) * (body.direction === "up" ? -1 : 1);
    return { dy, scrollY: await page.evaluate(`(scrollBy({ top: ${dy}, behavior: "instant" }), Math.round(scrollY))`) };
  },
  "/eval": async ({ page }, body) => ({ value: await page.evaluate(String(body.expression ?? "")) }),

  "/viewport": resizePage,
  "/media": async ({ page }, body) => ({
    ...(await page.setMedia({
      ...(typeof body.scheme === "string" ? { scheme: body.scheme === "dark" || body.scheme === "light" ? body.scheme : "" } : {}),
      ...(typeof body.reducedMotion === "boolean" ? { reducedMotion: body.reducedMotion } : {}),
    })),
  }),
  "/screenshot": async ({ page }, body) => {
    const image = await page.screenshot({ full: Boolean(body.full), element: text(body.element) });
    const path = text(body.out) || join(tmpdir(), "multica-browser-shots", `shot-${Date.now()}.png`);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, image);
    // A PNG keeps its size in its first bytes.
    return { path, width: image.readUInt32BE(16), height: image.readUInt32BE(20) };
  },
};

async function answer(method: string, url: URL, body: Body): Promise<Body> {
  const path = url.pathname;
  const pageId = text(body.page) || url.searchParams.get("page") || "";
  // The daemon names the agent and its run in the environment of every run.
  const agent = (text(body.agent) || url.searchParams.get("agent") || "").slice(0, 80);
  const caller = { agent, run: text(body.run) || url.searchParams.get("run") || agent };

  if (method === "GET") {
    switch (path) {
      case "/health":
        return { tabs: tabs.size };
      case "/tabs":
        return {
          tabs: [...tabs.values()].map(({ tabId, guest }) => ({
            pageId: tabId,
            url: guest.getURL(),
            title: guest.getTitle(),
            active: tabId === frontTabId,
            yours: Boolean(agent) && drivers.pageOf(caller.run) === tabId,
            driver: drivers.driverOf(tabId),
            annotationsCount: annotationsByTab.get(tabId)?.length ?? 0,
          })),
        };
      case "/tabs/annotations": {
        const { tabId } = targetOf(pageId, caller);
        const annotations = (annotationsByTab.get(tabId) ?? []).map(({ screenshotDataUrl, ...note }) => ({
          ...note,
          hasScreenshot: Boolean(screenshotDataUrl),
        }));
        return { pageId: tabId, annotations };
      }
      case "/console":
      case "/network": {
        const { tabId, guest } = targetOf(pageId, caller);
        const entries = pageLogs(guest.id)[path === "/console" ? "console" : "network"];
        return { pageId: tabId, entries: entries.slice(-(Number(url.searchParams.get("limit")) || 50)) };
      }
    }
  }
  if (method === "POST") {
    if (path === "/tabs/create") return openTab(body, caller);
    const action = ACTIONS[path];
    if (action || ["/tabs/close", "/tabs/show", "/release", "/dialog", "/wait"].includes(path)) {
      const tab = targetOf(pageId, caller);
      const { tabId, guest, page } = tab;
      if (path === "/wait") return { pageId: tabId, ...(await waitOn(tab, body, caller)) };
      if (!drivers.use(tabId, caller)) throw new PageError(423, HELD);
      switch (path) {
        case "/tabs/close":
          if (agent && !drivers.mayClose(tabId)) {
            drivers.release(tabId);
            throw new PageError(403, "This page is a person's. You no longer use it, and it stays open.");
          }
          closeTab(tabId);
          return { closedPageId: tabId };
        case "/tabs/show":
          tellWindow(FORK_BROWSER_OPEN_TAB_EVENT, { tabId, url: guest.getURL(), agent: "" });
          return { pageId: tabId };
        case "/release":
          drivers.release(tabId);
          return { pageId: tabId };
        case "/dialog":
          return { pageId: tabId, ...page.answerDialog(body.accept !== false, String(body.text ?? "")) };
      }
      await page.ready();
      const result = await action!(tab, body);
      const dialog = page.openDialog();
      const latest = agent ? drivers.pageOf(caller.run) : tabId;
      const opened = latest && latest !== tabId ? { openedPageId: latest } : {};
      const files = page.takeSaved();
      // Nobody hands a page back for a caller without a name.
      if (!agent && !dialog) page.giveBack();
      return { pageId: tabId, url: guest.getURL(), ...result, ...opened, ...(files.length ? { files } : {}), ...(dialog ? { dialog } : {}) };
    }
  }
  throw new PageError(404, `Unknown bridge route: ${method} ${path}`);
}

async function readJsonBody(req: http.IncomingMessage): Promise<Body> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 2 * 1024 * 1024) throw new PageError(413, "Request body too large");
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf-8").trim();
  return raw ? (JSON.parse(raw) as Body) : {};
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  try {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const body = req.method === "POST" ? await readJsonBody(req) : {};
    const { agentBrowser, agentTerminals } = forkSettings();
    const forTerminals = url.pathname.startsWith("/terminals");
    if (forTerminals ? !agentTerminals : !agentBrowser) {
      const what = forTerminals ? "terminals" : "the browser";
      throw new PageError(403, `Agents may not use ${what}: a person turned it off in Multica's settings. Do not try again.`);
    }
    if (await handleTerminalBridgeRequest(req, res, url, body, sendJson)) return;
    sendJson(res, 200, { ok: true, ...(await answer(req.method ?? "GET", url, body)) });
  } catch (error) {
    const status = error instanceof PageError ? error.status : 500;
    sendJson(res, status, { ok: false, error: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * Whether agents can find an app that answers. A second copy of the app leaves
 * its own address behind when it quits, and then this one has to put its back.
 */
async function isAnnounced(): Promise<boolean> {
  try {
    const { pid } = JSON.parse(await readFile(BRIDGE_INFO_PATH, "utf-8")) as { pid: number };
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function setupForkBrowserBridge(getWindow: () => BrowserWindow | null): void {
  getMainWindow = getWindow;
  ipcMain.handle(FORK_BROWSER_REGISTER_TAB, (_event, tab: ForkBrowserRegistration) => ({ ok: register(tab) }));
  ipcMain.handle(FORK_BROWSER_UNREGISTER_TAB, (_event, tabId: string) => {
    forget(tabId);
    return { ok: true };
  });
  const notes = new BrowserNotes(join(app.getPath("userData"), "browser-notes"));
  void notes.forgetOld();
  ipcMain.handle(FORK_BROWSER_READ_ANNOTATIONS, async (_event, tabId: string) => {
    const kept = await notes.read(tabId);
    annotationsByTab.set(tabId, kept);
    return kept;
  });
  ipcMain.handle(
    FORK_BROWSER_SYNC_ANNOTATIONS,
    async (_event, { tabId, annotations }: { tabId: string; annotations: ForkBrowserTabAnnotation[] }) => {
      annotationsByTab.set(tabId, annotations);
      await notes.save(tabId, annotations);
      return { ok: true };
    },
  );
  ipcMain.handle(FORK_BROWSER_GET_LOGS, (_event, webContentsId: number): ForkBrowserLogsResult => {
    const { console, network } = pageLogs(webContentsId);
    return { console, network };
  });
  ipcMain.on(FORK_BROWSER_HOLD, (_event, { tabId, held }: { tabId: string; held: boolean }) => drivers.hold(tabId, held));

  if (bridgeServer) return;
  const token = randomBytes(32).toString("hex");
  const server = http.createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) return sendJson(res, 401, { ok: false, error: "Unauthorized" });
    void handle(req, res);
  });
  const announce = async () => {
    const address = server.address();
    if (!address || typeof address === "string") return;
    await mkdir(dirname(BRIDGE_INFO_PATH), { recursive: true });
    const info = { port: address.port, token, pid: process.pid, updatedAt: new Date().toISOString() };
    await writeFile(BRIDGE_INFO_PATH, `${JSON.stringify(info, null, 2)}\n`, { mode: 0o600 });
    await chmod(BRIDGE_INFO_PATH, 0o600);
  };
  setInterval(() => {
    drivers.sweep(frontTabId).forEach(closeTab);
    void isAnnounced().then((found) => (found ? undefined : announce()));
  }, 60_000).unref();
  server.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EADDRINUSE") server.listen(0, "127.0.0.1", () => void announce());
  });
  server.listen(PREFERRED_PORT, "127.0.0.1", () => void announce());
  bridgeServer = server;
}
