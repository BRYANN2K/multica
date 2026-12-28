// The last console lines and requests of every page, kept as they happen.

import { session, type WebContents } from "electron";
import { parseGrabReport } from "../../shared/element-grab/parse-grab-report";
import type { ForkBrowserConsoleEntry, ForkBrowserLogsResult, ForkBrowserNetworkEntry } from "../../shared/fork-workbench";
import { PREVIEW_PARTITION } from "../preview-capture";

interface PageLogs extends ForkBrowserLogsResult {
  /** When the document on screen started loading. */
  since: number;
  /** Why the last load failed. Empty when it did not. */
  loadError: string;
}

const MAX_ENTRIES = 200;
/** A load replaced by another one, and a look in the cache that found nothing. */
const HARMLESS = new Set(["net::ERR_ABORTED", "net::ERR_CACHE_MISS"]);

const logs = new Map<number, PageLogs>();
let networkWatched = false;

export const pageLogs = (webContentsId: number): PageLogs =>
  logs.get(webContentsId) ?? { console: [], network: [], since: 0, loadError: "" };

/** Errors since the page was loaded: what a check has to answer for. */
export function pageProblems(webContentsId: number) {
  const { console: lines, network, since } = pageLogs(webContentsId);
  return {
    consoleErrors: lines
      .filter((entry) => entry.ts >= since && entry.level === "error")
      .map((entry) => entry.message.slice(0, 500))
      .slice(-20),
    failedRequests: network
      .filter((entry) => entry.ts >= since && (entry.statusCode >= 400 || (entry.error && !HARMLESS.has(entry.error))))
      .map((entry) => `${entry.error || entry.statusCode} ${entry.method} ${entry.url.slice(0, 300)}`)
      .slice(-20),
  };
}

function push<T>(list: T[], entry: T): void {
  list.push(entry);
  if (list.length > MAX_ENTRIES) list.shift();
}

function watchNetwork(): void {
  if (networkWatched) return;
  networkWatched = true;
  const { webRequest } = session.fromPartition(PREVIEW_PARTITION);
  const record = (
    { webContentsId, method, url, resourceType }: { webContentsId?: number; method: string; url: string; resourceType: string },
    result: Pick<ForkBrowserNetworkEntry, "statusCode" | "error">,
  ) => {
    const page = webContentsId === undefined ? undefined : logs.get(webContentsId);
    if (page) push(page.network, { method, url: url.slice(0, 1000), resourceType, ts: Date.now(), ...result });
  };
  webRequest.onCompleted((details) => record(details, { statusCode: details.statusCode }));
  webRequest.onErrorOccurred((details) => record(details, { statusCode: 0, error: details.error }));
}

/** Start keeping the logs of a page. Safe to call twice. */
export function watchPage(guest: WebContents): void {
  const { id } = guest;
  if (logs.has(id)) return;
  watchNetwork();
  const page: PageLogs = { console: [], network: [], since: Date.now(), loadError: "" };
  logs.set(id, page);
  guest.on("console-message", ({ level, message, lineNumber, sourceId }) => {
    // The annotate script reports to the host through the console.
    if (parseGrabReport(message)) return;
    const entry: ForkBrowserConsoleEntry = {
      level: level === "warning" ? "warn" : level,
      message: message.slice(0, 2000),
      source: sourceId,
      line: lineNumber,
      ts: Date.now(),
    };
    push(page.console, entry);
  });
  guest.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
    if (!isMainFrame || isSameDocument) return;
    page.since = Date.now();
    page.loadError = "";
  });
  guest.on("did-fail-load", (_event, _code, description, _url, isMainFrame) => {
    if (isMainFrame && description !== "ERR_ABORTED") page.loadError = description;
  });
  guest.once("destroyed", () => logs.delete(id));
}
