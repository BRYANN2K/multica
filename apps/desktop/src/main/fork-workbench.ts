// IPC surface of the fork's workbench. The work lives in `./fork/*`, which
// stays free of Electron. Nothing here writes to a project: the only file it
// ever saves is the user's list of extra folders.

import { BrowserWindow, dialog, ipcMain } from "electron";
import {
  FORK_WORKBENCH_ADD_PROJECT,
  FORK_WORKBENCH_CHANGES,
  FORK_WORKBENCH_FETCH_REPO,
  FORK_WORKBENCH_FILE_DIFF,
  FORK_WORKBENCH_GREP,
  FORK_WORKBENCH_ISSUE_WORK,
  FORK_WORKBENCH_LIST_DIR,
  FORK_WORKBENCH_LIST_PROJECTS,
  FORK_WORKBENCH_LIST_REFS,
  FORK_WORKBENCH_DISK,
  FORK_WORKBENCH_LOCAL_SERVERS,
  FORK_WORKBENCH_BRANCHES,
  FORK_WORKBENCH_BRANCH_NAMES,
  FORK_WORKBENCH_OPEN_PULLS,
  FORK_WORKBENCH_PULLS,
  FORK_WORKBENCH_READ_FILE,
  FORK_WORKBENCH_RESOLVE_PROJECT,
  FORK_WORKBENCH_SEARCH_FILES,
  FORK_WORKBENCH_STATUS,
  type ForkFileDiffRequest,
  type ForkPullRequest,
  type ForkResolveProjectRequest,
  type ForkReviewScope,
} from "../shared/fork-workbench";
import { listDirectory, readProjectFile, searchFiles } from "./fork/files";
import { fetchRepo, grepFiles, listChanges, listGitRefs, readFileDiff, readStatus } from "./fork/git";
import { listBranches, readBranches } from "./fork/branches";
import { readDisk } from "./fork/disk";
import { listLocalServers } from "./fork/local-servers";
import { readOpenPulls } from "./fork/open-pulls";
import { readIssueWork, readPulls } from "./fork/pulls";
import { invalidateSources, listSources, resolveProjectSources, saveCustomDir } from "./fork/sources";

export function setupForkWorkbench(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle(FORK_WORKBENCH_LIST_PROJECTS, () => listSources());
  ipcMain.handle(FORK_WORKBENCH_RESOLVE_PROJECT, (_event, req: ForkResolveProjectRequest) =>
    resolveProjectSources(req),
  );
  ipcMain.handle(FORK_WORKBENCH_FETCH_REPO, async (_event, projectRoot: string) => {
    const result = await fetchRepo(projectRoot);
    invalidateSources();
    return result;
  });
  ipcMain.handle(FORK_WORKBENCH_ADD_PROJECT, async () => {
    const window = getWindow();
    const options = { properties: ["openDirectory" as const] };
    const picked = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options);
    if (picked.canceled || !picked.filePaths[0]) return { ok: false, cancelled: true };
    return { ok: true, path: await saveCustomDir(picked.filePaths[0]) };
  });

  ipcMain.handle(
    FORK_WORKBENCH_LIST_DIR,
    (_event, req: { projectRoot: string; relPath: string; ref?: string }) =>
      listDirectory(req.projectRoot, req.relPath, req.ref),
  );
  ipcMain.handle(
    FORK_WORKBENCH_SEARCH_FILES,
    (_event, req: { projectRoot: string; query: string; ref?: string }) =>
      searchFiles(req.projectRoot, req.query, req.ref),
  );
  ipcMain.handle(
    FORK_WORKBENCH_READ_FILE,
    (_event, req: { projectRoot: string; relPath: string; ref?: string }) =>
      readProjectFile(req.projectRoot, req.relPath, req.ref),
  );

  ipcMain.handle(FORK_WORKBENCH_LIST_REFS, (_event, projectRoot: string) => listGitRefs(projectRoot));
  ipcMain.handle(
    FORK_WORKBENCH_CHANGES,
    (_event, req: { projectRoot: string; scope: ForkReviewScope; ignoreWhitespace: boolean }) =>
      listChanges(req.projectRoot, req.scope, req.ignoreWhitespace),
  );
  ipcMain.handle(FORK_WORKBENCH_FILE_DIFF, (_event, req: ForkFileDiffRequest) => readFileDiff(req));
  ipcMain.handle(FORK_WORKBENCH_STATUS, (_event, projectRoot: string) => readStatus(projectRoot));
  ipcMain.handle(
    FORK_WORKBENCH_GREP,
    (_event, req: { projectRoot: string; query: string; ref?: string }) =>
      grepFiles(req.projectRoot, req.query, req.ref ?? null),
  );
  ipcMain.handle(FORK_WORKBENCH_BRANCHES, (_event, repo: string, names: string[]) => readBranches(repo, names));
  ipcMain.handle(FORK_WORKBENCH_BRANCH_NAMES, (_event, repo: string) => listBranches(repo));
  ipcMain.handle(FORK_WORKBENCH_OPEN_PULLS, (_event, repo: string, numbers: number[]) => readOpenPulls(repo, numbers));
  ipcMain.handle(FORK_WORKBENCH_PULLS, (_event, req: { repo: string; pulls: ForkPullRequest[] }) =>
    readPulls(req.repo, req.pulls),
  );
  ipcMain.handle(FORK_WORKBENCH_ISSUE_WORK, (_event, identifier: string) => readIssueWork(identifier));
  ipcMain.handle(FORK_WORKBENCH_DISK, () => readDisk());
  ipcMain.handle(FORK_WORKBENCH_LOCAL_SERVERS, () => listLocalServers());
}
