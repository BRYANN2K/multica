// Tries the commands of the promises for the window, while no agent works here.

import { homedir } from "node:os";
import { join } from "node:path";
import { app, ipcMain, type BrowserWindow } from "electron";
import type { MergedPull, PromiseCheck } from "@multica/core/projects/promises";
import { FORK_PROMISES_EVENT, FORK_PROMISES_MERGED, FORK_PROMISES_RUN, FORK_PROMISES_STATE, FORK_PROMISES_WATCH } from "../shared/fork-promises";
import { agentsAtWork } from "./daemon-manager";
import { readGitHubToken } from "./fork/github-token";
import { PromiseRuns } from "./fork/promise-runs";
import { repositoryOf } from "./fork/pulls";
import { GitHubTrain } from "./fork/train-github";

async function mergedPulls(pulls: { repo: string; number: number }[]): Promise<MergedPull[]> {
  const hub = new GitHubTrain(await readGitHubToken());
  const found: MergedPull[] = [];
  for (const [repo, group] of Map.groupBy(pulls, ({ repo }) => repo)) {
    for (const pull of (await hub.pulls(repo, group.map(({ number }) => number))).values()) {
      if (pull.state === "merged" && pull.mergeCommit) found.push({ repo, number: pull.number, url: pull.url, branch: pull.base, commit: pull.mergeCommit });
    }
  }
  return found;
}

export function setupForkPromises(windows: () => BrowserWindow[]): void {
  const runs = new PromiseRuns({
    file: join(homedir(), ".multica", "promises.json"),
    folder: join(homedir(), ".multica", "promise-runs"),
    rootOf: repositoryOf,
    isBusy: agentsAtWork,
    onChange: (state) => {
      for (const window of windows()) window.webContents.send(FORK_PROMISES_EVENT, state);
    },
  });
  ipcMain.handle(FORK_PROMISES_MERGED, (_event, pulls: { repo: string; number: number }[]) => mergedPulls(pulls));
  ipcMain.handle(FORK_PROMISES_WATCH, (_event, workspace: string, checks: PromiseCheck[], everyMinutes: number) =>
    runs.watch(workspace, checks, everyMinutes),
  );
  ipcMain.handle(FORK_PROMISES_RUN, () => runs.run());
  ipcMain.handle(FORK_PROMISES_STATE, () => runs.state());
  app.on("will-quit", () => void runs.rest());
}
