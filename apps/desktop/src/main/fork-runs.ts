// Starts and stops the apps of pull requests for the window.

import { app, ipcMain, webContents, type BrowserWindow } from "electron";
import {
  FORK_RUN_CAN,
  FORK_RUN_KEPT,
  FORK_RUN_LIST,
  FORK_RUN_LOG,
  FORK_RUN_REMOVE,
  FORK_RUN_START,
  FORK_RUN_STOP,
  FORK_RUNS_EVENT,
  type ForkRunRequest,
} from "../shared/fork-runs";
import { forkSettings } from "./fork-settings";
import { PullRuns } from "./fork/pull-runs";

const SWEEP_MS = 60_000;

const openPages = () =>
  webContents
    .getAllWebContents()
    .filter((contents) => contents.getType() === "webview")
    .map((contents) => contents.getURL());

export function setupForkRuns(windows: () => BrowserWindow[]): void {
  const runs = new PullRuns((list) => {
    for (const window of windows()) window.webContents.send(FORK_RUNS_EVENT, list);
  });
  ipcMain.handle(FORK_RUN_CAN, (_event, root: string, sha: string) => runs.can(root, sha));
  ipcMain.handle(FORK_RUN_LIST, () => runs.list());
  ipcMain.handle(FORK_RUN_LOG, (_event, key: string) => runs.log(key));
  // It takes minutes: the window follows it through the event.
  ipcMain.handle(FORK_RUN_START, (_event, request: ForkRunRequest) => void runs.start(request));
  ipcMain.handle(FORK_RUN_STOP, (_event, key: string) => runs.stop(key));
  ipcMain.handle(FORK_RUN_KEPT, () => runs.kept());
  ipcMain.handle(FORK_RUN_REMOVE, (_event, name: string) => runs.remove(name));
  setInterval(() => void runs.sweep(openPages(), forkSettings().runIdleMinutes), SWEEP_MS).unref();
  app.on("will-quit", () => runs.endAll());
  void runs.tidy();
}
