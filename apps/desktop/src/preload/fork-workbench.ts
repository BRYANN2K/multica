import { ipcRenderer } from "electron";
import * as runs from "../shared/fork-runs";
import * as settings from "../shared/fork-settings";
import * as tickets from "../shared/fork-tickets";
import * as promises from "../shared/fork-promises";
import * as pullChecks from "../shared/fork-pull-checks";
import * as train from "../shared/fork-train";
import * as ipc from "../shared/fork-workbench";

function listen<T>(channel: string) {
  return (callback: (payload: T) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: T) => callback(payload);
    ipcRenderer.on(channel, handler);
    return () => {
      ipcRenderer.removeListener(channel, handler);
    };
  };
}

export const forkWorkbenchApi: ipc.ForkWorkbenchApi = {
  listProjects: () => ipcRenderer.invoke(ipc.FORK_WORKBENCH_LIST_PROJECTS),
  resolveProjectSources: (req) => ipcRenderer.invoke(ipc.FORK_WORKBENCH_RESOLVE_PROJECT, req),
  fetchRepo: (projectRoot) => ipcRenderer.invoke(ipc.FORK_WORKBENCH_FETCH_REPO, projectRoot),
  addProjectDir: () => ipcRenderer.invoke(ipc.FORK_WORKBENCH_ADD_PROJECT),

  listDir: (projectRoot, relPath, ref) =>
    ipcRenderer.invoke(ipc.FORK_WORKBENCH_LIST_DIR, { projectRoot, relPath, ref }),
  searchFiles: (projectRoot, query, ref) =>
    ipcRenderer.invoke(ipc.FORK_WORKBENCH_SEARCH_FILES, { projectRoot, query, ref }),
  readFile: (projectRoot, relPath, ref) =>
    ipcRenderer.invoke(ipc.FORK_WORKBENCH_READ_FILE, { projectRoot, relPath, ref }),
  grep: (projectRoot, query, ref) =>
    ipcRenderer.invoke(ipc.FORK_WORKBENCH_GREP, { projectRoot, query, ref }),

  listGitRefs: (projectRoot) => ipcRenderer.invoke(ipc.FORK_WORKBENCH_LIST_REFS, projectRoot),
  listChanges: (projectRoot, scope, ignoreWhitespace) =>
    ipcRenderer.invoke(ipc.FORK_WORKBENCH_CHANGES, { projectRoot, scope, ignoreWhitespace }),
  readFileDiff: (request) => ipcRenderer.invoke(ipc.FORK_WORKBENCH_FILE_DIFF, request),
  readStatus: (projectRoot) => ipcRenderer.invoke(ipc.FORK_WORKBENCH_STATUS, projectRoot),

  readPulls: (repo, pulls) => ipcRenderer.invoke(ipc.FORK_WORKBENCH_PULLS, { repo, pulls }),
  readOpenPulls: (repo, numbers) => ipcRenderer.invoke(ipc.FORK_WORKBENCH_OPEN_PULLS, repo, numbers),
  readBranches: (repo, names) => ipcRenderer.invoke(ipc.FORK_WORKBENCH_BRANCHES, repo, names),
  listBranches: (repo) => ipcRenderer.invoke(ipc.FORK_WORKBENCH_BRANCH_NAMES, repo),
  readIssueWork: (identifier) => ipcRenderer.invoke(ipc.FORK_WORKBENCH_ISSUE_WORK, identifier),

  readDisk: () => ipcRenderer.invoke(ipc.FORK_WORKBENCH_DISK),
  listLocalServers: () => ipcRenderer.invoke(ipc.FORK_WORKBENCH_LOCAL_SERVERS),
  registerBrowserTab: (payload) => ipcRenderer.invoke(ipc.FORK_BROWSER_REGISTER_TAB, payload),
  unregisterBrowserTab: (tabId) => ipcRenderer.invoke(ipc.FORK_BROWSER_UNREGISTER_TAB, tabId),
  syncBrowserAnnotations: (tabId, annotations) =>
    ipcRenderer.invoke(ipc.FORK_BROWSER_SYNC_ANNOTATIONS, { tabId, annotations }),
  readBrowserAnnotations: (tabId) => ipcRenderer.invoke(ipc.FORK_BROWSER_READ_ANNOTATIONS, tabId),
  onBrowserKey: listen(ipc.FORK_BROWSER_KEY_EVENT),
  getBrowserLogs: (webContentsId) => ipcRenderer.invoke(ipc.FORK_BROWSER_GET_LOGS, webContentsId),
  onOpenBrowserTab: listen(ipc.FORK_BROWSER_OPEN_TAB_EVENT),
  onCloseBrowserTab: listen(ipc.FORK_BROWSER_CLOSE_TAB_EVENT),
  holdBrowserTab: (tabId, held) => ipcRenderer.send(ipc.FORK_BROWSER_HOLD, { tabId, held }),
  onBrowserDriver: listen(ipc.FORK_BROWSER_DRIVER_EVENT),
  onBrowserPointer: listen(ipc.FORK_BROWSER_POINTER_EVENT),
  onBrowserViewport: listen(ipc.FORK_BROWSER_VIEWPORT_EVENT),

  onOpenLink: (open) => {
    const stop = listen<ipc.ForkLink>(ipc.FORK_LINK_OPEN_EVENT)(open);
    ipcRenderer.send(ipc.FORK_LINK_READY, true);
    return () => {
      stop();
      ipcRenderer.send(ipc.FORK_LINK_READY, false);
    };
  },

  tickets: {
    accounts: (again) => ipcRenderer.invoke(tickets.FORK_TICKET_ACCOUNTS, again),
    connectLinear: (key) => ipcRenderer.invoke(tickets.FORK_TICKET_CONNECT, key),
    read: (refs) => ipcRenderer.invoke(tickets.FORK_TICKET_READ, refs),
    choices: (ref) => ipcRenderer.invoke(tickets.FORK_TICKET_CHOICES, ref),
    update: (ref, patch) => ipcRenderer.invoke(tickets.FORK_TICKET_UPDATE, ref, patch),
    comment: (ref, body) => ipcRenderer.invoke(tickets.FORK_TICKET_COMMENT, ref, body),
    search: (query) => ipcRenderer.invoke(tickets.FORK_TICKET_SEARCH, query),
    open: (request) => ipcRenderer.invoke(tickets.FORK_TICKET_OPEN, request),
    take: (ref) => ipcRenderer.invoke(tickets.FORK_TICKET_TAKE, ref),
  },

  settings: {
    get: () => ipcRenderer.invoke(settings.FORK_SETTINGS_GET),
    set: (patch) => ipcRenderer.invoke(settings.FORK_SETTINGS_SET, patch),
    onChange: listen(settings.FORK_SETTINGS_EVENT),
    browserSites: () => ipcRenderer.invoke(settings.FORK_BROWSER_SITES),
    clearBrowser: () => ipcRenderer.invoke(settings.FORK_BROWSER_CLEAR),
  },

  runs: {
    can: (root, sha) => ipcRenderer.invoke(runs.FORK_RUN_CAN, root, sha),
    list: () => ipcRenderer.invoke(runs.FORK_RUN_LIST),
    start: (request) => ipcRenderer.invoke(runs.FORK_RUN_START, request),
    stop: (key) => ipcRenderer.invoke(runs.FORK_RUN_STOP, key),
    log: (key) => ipcRenderer.invoke(runs.FORK_RUN_LOG, key),
    kept: () => ipcRenderer.invoke(runs.FORK_RUN_KEPT),
    remove: (name) => ipcRenderer.invoke(runs.FORK_RUN_REMOVE, name),
    onChange: listen(runs.FORK_RUNS_EVENT),
  },

  pullChecks: {
    failed: (repo, sha, lines) => ipcRenderer.invoke(pullChecks.FORK_PULL_CHECKS_FAILED, repo, sha, lines),
    rerun: (repo, sha) => ipcRenderer.invoke(pullChecks.FORK_PULL_CHECKS_RERUN, repo, sha),
  },

  train: {
    plan: (request) => ipcRenderer.invoke(train.FORK_TRAIN_PLAN, request),
    start: (plan) => ipcRenderer.invoke(train.FORK_TRAIN_START, plan),
    stop: (id) => ipcRenderer.invoke(train.FORK_TRAIN_STOP, id),
    list: () => ipcRenderer.invoke(train.FORK_TRAIN_LIST),
    onChange: listen(train.FORK_TRAIN_EVENT),
  },
  promises: {
    merged: (pulls) => ipcRenderer.invoke(promises.FORK_PROMISES_MERGED, pulls),
    watch: (workspace, checks, everyMinutes) => ipcRenderer.invoke(promises.FORK_PROMISES_WATCH, workspace, checks, everyMinutes),
    run: () => ipcRenderer.invoke(promises.FORK_PROMISES_RUN),
    state: () => ipcRenderer.invoke(promises.FORK_PROMISES_STATE),
    onChange: listen(promises.FORK_PROMISES_EVENT),
  },

  listTerminalTargets: () => ipcRenderer.invoke(ipc.FORK_TERMINAL_LIST_TARGETS),
  listTerminalPods: () => ipcRenderer.invoke(ipc.FORK_TERMINAL_LIST_PODS),
  addTerminalTarget: (label, commandLine) =>
    ipcRenderer.invoke(ipc.FORK_TERMINAL_ADD_TARGET, { label, commandLine }),
  removeTerminalTarget: (id) => ipcRenderer.invoke(ipc.FORK_TERMINAL_REMOVE_TARGET, id),
  spawnTerminal: (req) => ipcRenderer.invoke(ipc.FORK_TERMINAL_SPAWN, req),
  getTerminalSnapshot: (termId) => ipcRenderer.invoke(ipc.FORK_TERMINAL_GET_BUFFER, termId),
  killTerminal: (termId) => ipcRenderer.invoke(ipc.FORK_TERMINAL_KILL, termId),
  getTerminalAppearance: () => ipcRenderer.invoke(ipc.FORK_TERMINAL_APPEARANCE),
  holdTerminal: (termId, held) => ipcRenderer.send(ipc.FORK_TERMINAL_HOLD, { termId, held }),
  writeTerminal: (termId, data) => ipcRenderer.send(ipc.FORK_TERMINAL_WRITE, { termId, data }),
  resizeTerminal: (termId, cols, rows) =>
    ipcRenderer.send(ipc.FORK_TERMINAL_RESIZE, { termId, cols, rows }),
  onTerminalData: listen(ipc.FORK_TERMINAL_DATA_EVENT),
  onTerminalState: listen(ipc.FORK_TERMINAL_STATE_EVENT),
  onTerminalExit: listen(ipc.FORK_TERMINAL_EXIT_EVENT),
  onOpenTerminalTab: listen(ipc.FORK_TERMINAL_OPEN_TAB_EVENT),
  onCloseTerminalTab: listen(ipc.FORK_TERMINAL_CLOSE_TAB_EVENT),
};
