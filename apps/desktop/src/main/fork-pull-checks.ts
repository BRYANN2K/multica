// Reads and reruns the failed checks of a pull request for the window.

import { ipcMain } from "electron";
import { FORK_PULL_CHECKS_FAILED, FORK_PULL_CHECKS_RERUN } from "../shared/fork-pull-checks";
import { readGitHubToken } from "./fork/github-token";
import { PullChecks } from "./fork/pull-checks";

export function setupForkPullChecks(): void {
  const checks = new PullChecks(readGitHubToken);
  ipcMain.handle(FORK_PULL_CHECKS_FAILED, (_event, repo: string, sha: string, lines: number) => checks.failed(repo, sha, lines));
  ipcMain.handle(FORK_PULL_CHECKS_RERUN, (_event, repo: string, sha: string) => checks.rerun(repo, sha));
}
