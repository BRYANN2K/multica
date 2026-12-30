// Runs the merge trains for the window, and goes on with them when the app opens.

import { homedir } from "node:os";
import { join } from "node:path";
import { app, ipcMain, type BrowserWindow } from "electron";
import type { TrainPlan, TrainRequest } from "@multica/core/projects/train";
import { FORK_TRAIN_EVENT, FORK_TRAIN_LIST, FORK_TRAIN_PLAN, FORK_TRAIN_START, FORK_TRAIN_STOP } from "../shared/fork-train";
import { readGitHubToken } from "./fork/github-token";
import { repositoryOf } from "./fork/pulls";
import { Trains } from "./fork/train";
import { GitHubTrain } from "./fork/train-github";

/** Signing in or out of `gh` is noticed after this long. */
const TOKEN_MS = 5 * 60_000;
/** Reading the trains kept can wait until the window is there. */
const RESUME_MS = 10_000;

let hub: Promise<GitHubTrain | null> | null = null;

function getHub() {
  if (!hub) {
    hub = readGitHubToken().then(
      (token) => new GitHubTrain(token),
      () => null,
    );
    setTimeout(() => (hub = null), TOKEN_MS).unref();
  }
  return hub;
}

export function setupForkTrain(windows: () => BrowserWindow[]): void {
  const trains = new Trains({
    file: join(homedir(), ".multica", "trains.json"),
    hub: getHub,
    rootOf: repositoryOf,
    onChange: (runs) => {
      for (const window of windows()) window.webContents.send(FORK_TRAIN_EVENT, runs);
    },
  });
  ipcMain.handle(FORK_TRAIN_PLAN, (_event, request: TrainRequest) => trains.plan(request));
  ipcMain.handle(FORK_TRAIN_START, (_event, plan: TrainPlan) => trains.start(plan));
  ipcMain.handle(FORK_TRAIN_STOP, (_event, id: string) => trains.stop(id));
  ipcMain.handle(FORK_TRAIN_LIST, () => trains.list());
  setTimeout(() => void trains.resume(), RESUME_MS).unref();
  app.on("will-quit", () => void trains.rest());
}
