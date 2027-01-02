// Fork-only IPC channels and types for the Desktop Workbench:
// - Files panel (tree, content search, changes) and the file viewer tab
// - Code review of a local checkout, an agent worktree or a bare git cache
// - Browser tabs and the agent browser bridge
// - Terminals (local, Kubernetes, SSH, custom) and the agent terminal bridge

import type { ReadBranches } from "@multica/core/projects/branches";
import type { OpenPullFiles } from "@multica/core/projects/open-pulls";
import type { PromisesApi } from "@multica/core/projects/promises";
import type { TrainApi } from "@multica/core/projects/train";
import type { ForkPullChecksApi } from "./fork-pull-checks";
import type { ForkRunsApi } from "./fork-runs";
import type { ForkSettingsApi } from "./fork-settings";
import type { ForkTicketsApi } from "./fork-tickets";

export const FORK_WORKBENCH_LIST_PROJECTS = "fork-workbench:list-projects";
export const FORK_WORKBENCH_RESOLVE_PROJECT = "fork-workbench:resolve-project";
export const FORK_WORKBENCH_FETCH_REPO = "fork-workbench:fetch-repo";
export const FORK_WORKBENCH_ADD_PROJECT = "fork-workbench:add-project";
export const FORK_WORKBENCH_LIST_DIR = "fork-workbench:list-dir";
export const FORK_WORKBENCH_SEARCH_FILES = "fork-workbench:search-files";
export const FORK_WORKBENCH_READ_FILE = "fork-workbench:read-file";
export const FORK_WORKBENCH_LIST_REFS = "fork-workbench:list-refs";
export const FORK_WORKBENCH_CHANGES = "fork-workbench:changes";
export const FORK_WORKBENCH_FILE_DIFF = "fork-workbench:file-diff";
export const FORK_WORKBENCH_STATUS = "fork-workbench:status";
export const FORK_WORKBENCH_GREP = "fork-workbench:grep";
export const FORK_WORKBENCH_PULLS = "fork-workbench:pulls";
export const FORK_WORKBENCH_BRANCHES = "fork-workbench:branches";
export const FORK_WORKBENCH_BRANCH_NAMES = "fork-workbench:branch-names";
export const FORK_WORKBENCH_OPEN_PULLS = "fork-workbench:open-pulls";
export const FORK_WORKBENCH_ISSUE_WORK = "fork-workbench:issue-work";
export const FORK_WORKBENCH_DISK = "fork-workbench:disk";
export const FORK_WORKBENCH_LOCAL_SERVERS = "fork-workbench:local-servers";

export const FORK_BROWSER_REGISTER_TAB = "fork-browser:register-tab";
export const FORK_BROWSER_UNREGISTER_TAB = "fork-browser:unregister-tab";
export const FORK_BROWSER_SYNC_ANNOTATIONS = "fork-browser:sync-annotations";
export const FORK_BROWSER_READ_ANNOTATIONS = "fork-browser:read-annotations";
export const FORK_BROWSER_KEY_EVENT = "fork-browser:key";
export const FORK_BROWSER_OPEN_TAB_EVENT = "fork-browser:open-tab";
export const FORK_BROWSER_CLOSE_TAB_EVENT = "fork-browser:close-tab";
export const FORK_BROWSER_GET_LOGS = "fork-browser:get-logs";
export const FORK_BROWSER_HOLD = "fork-browser:hold";
export const FORK_BROWSER_DRIVER_EVENT = "fork-browser:driver";
export const FORK_BROWSER_POINTER_EVENT = "fork-browser:pointer";
export const FORK_BROWSER_VIEWPORT_EVENT = "fork-browser:viewport";

export const FORK_LINK_OPEN_EVENT = "fork-link:open";
export const FORK_LINK_READY = "fork-link:ready";

export const FORK_TERMINAL_LIST_TARGETS = "fork-terminal:list-targets";
export const FORK_TERMINAL_LIST_PODS = "fork-terminal:list-pods";
export const FORK_TERMINAL_ADD_TARGET = "fork-terminal:add-target";
export const FORK_TERMINAL_REMOVE_TARGET = "fork-terminal:remove-target";
export const FORK_TERMINAL_SPAWN = "fork-terminal:spawn";
export const FORK_TERMINAL_WRITE = "fork-terminal:write";
export const FORK_TERMINAL_RESIZE = "fork-terminal:resize";
export const FORK_TERMINAL_KILL = "fork-terminal:kill";
export const FORK_TERMINAL_GET_BUFFER = "fork-terminal:get-buffer";
export const FORK_TERMINAL_DATA_EVENT = "fork-terminal:data";
export const FORK_TERMINAL_EXIT_EVENT = "fork-terminal:exit";
export const FORK_TERMINAL_STATE_EVENT = "fork-terminal:state";
export const FORK_TERMINAL_HOLD = "fork-terminal:hold";
export const FORK_TERMINAL_APPEARANCE = "fork-terminal:appearance";
export const FORK_TERMINAL_OPEN_TAB_EVENT = "fork-terminal:open-tab";
export const FORK_TERMINAL_CLOSE_TAB_EVENT = "fork-terminal:close-tab";

export interface ForkProjectEntry {
  name: string;
  path: string;
  isGitRepo: boolean;
  isBare?: boolean;
  branch: string | null;
  remoteKey?: string | null;
  source: "custom" | "worktree" | "bare" | "projects";
  /** Identifier of the issue an agent worktree was made for, when its folder names one. */
  worktreeTask?: string;
  /** Agent worktrees only: when the folder was last touched. */
  updatedAt?: number;
}

export interface ForkResolveProjectRequest {
  repoUrls: string[];
  localDirs: string[];
}

export interface ForkDirEntry {
  name: string;
  relativePath: string;
  kind: "dir" | "file";
  size: number;
}

export interface ForkFileReadResult {
  ok: boolean;
  error?: string;
  relativePath: string;
  /** Empty when the file comes from a bare git cache. */
  fullPath: string;
  binary?: boolean;
  /** Set for image files small enough to draw. */
  imageDataUrl?: string;
  truncated?: boolean;
  size: number;
  lineCount: number;
  content: string;
}

export interface ForkGitCommitEntry {
  sha: string;
  shortSha: string;
  subject: string;
  author: string;
  relativeDate: string;
}

export interface ForkGitRefsResult {
  ok: boolean;
  error?: string;
  isBare: boolean;
  /** Empty when HEAD is detached. */
  currentBranch: string;
  defaultBase: string;
  localBranches: string[];
  remoteBranches: string[];
  recentCommits: ForkGitCommitEntry[];
}

/** Head value that means "the checkout as it is on disk", uncommitted work included. */
export const FORK_WORKTREE_HEAD = "WORKTREE";

/** What a review compares. */
export type ForkReviewScope =
  | { kind: "working"; area: "all" | "staged" | "unstaged" }
  | { kind: "branch"; base: string; head: string }
  | { kind: "commit"; sha: string }
  /** Two commits as they are, without looking for a fork point. */
  | { kind: "range"; base: string; head: string };

export type ForkChangeStatus = "M" | "A" | "D" | "R" | "?" | "U";

export interface ForkChangedFile {
  path: string;
  previousPath?: string;
  status: ForkChangeStatus;
  additions: number;
  deletions: number;
  binary: boolean;
  submodule?: boolean;
  /** Changes whenever the content on either side does. */
  signature: string;
}

/** What GitHub says of a pull request, enough to find its code here. */
export interface ForkPullRequest {
  baseBranch?: string;
  selectedBase?: string;
  number: number;
  branch: string | null;
  open: boolean;
  additions: number;
  deletions: number;
  changedFiles: number;
}

/** The code of a pull request, as read on this machine. */
export type ForkPullCode = { number: number } & (
  | { ok: false; error: string }
  | {
      ok: true;
      /** Fork point and last commit, as full shas. */
      baseSha: string;
      headSha: string;
      baseBranch: string;
      /** Signatures follow what the pull request changes, not what lands on its base. */
      files: ForkChangedFile[];
      /** Files that cannot be merged as they are. Null when nobody looked. */
      conflicts: string[] | null;
    }
);

export interface ForkPullsResult {
  /** The repository read. Empty when none on this machine has the code. */
  root: string;
  isBare: boolean;
  /** Set when GitHub could not be reached: what follows may be old. */
  offline: string | null;
  pulls: ForkPullCode[];
}

/** An agent's checkout for an issue, and the branches it made there. */
export interface ForkIssueWork {
  root: string;
  name: string;
  branch: string;
  base: string;
  uncommitted: number;
  /** Branches with commits the base does not have, newest first. */
  branches: { name: string; commits: number }[];
}

export interface ForkChangesResult {
  ok: boolean;
  error?: string;
  /** Short shas of both ends. `headSha` is empty when the head is the checkout on disk. */
  baseSha: string;
  headSha: string;
  files: ForkChangedFile[];
}

export interface ForkFileDiffRequest {
  projectRoot: string;
  scope: ForkReviewScope;
  file: Pick<ForkChangedFile, "path" | "previousPath" | "status">;
  ignoreWhitespace: boolean;
}

export type ForkFileDiffResult =
  /** `patch` is a unified diff carrying the whole file as context. */
  | { kind: "patch"; patch: string }
  /** A file git does not track yet. */
  | { kind: "added"; content: string }
  /** `patch` comes with images that are also text, i.e. SVG. */
  | { kind: "image"; before: string | null; after: string | null; patch?: string }
  | { kind: "binary" }
  | { kind: "too-large"; bytes: number }
  | { kind: "error"; error: string };

/** Working-tree state of a checkout, for marking the file tree. */
export type ForkStatusMap = Record<string, ForkChangeStatus>;

export interface ForkGrepMatch {
  path: string;
  line: number;
  text: string;
}

export interface ForkGrepResult {
  matches: ForkGrepMatch[];
  truncated: boolean;
  error?: string;
}

/** A dev server listening on this machine, or a running sandbox preview. */
export interface ForkLocalServer {
  name: string;
  url: string;
  port: number;
  source: "sandbox" | "process";
  /** The folder the process runs in, when known: it tells which project it serves. */
  cwd?: string;
}

/** What a key means to the browser, whether the page or the app has the keyboard. */
export type ForkBrowserKey = "address" | "find" | "reload" | "reload-fresh";

export interface ForkBrowserTabAnnotation {
  id: string;
  note: string;
  tag: string;
  selector: string;
  text: string;
  componentName?: string;
  sourceFile?: string;
  sourceLine?: number;
  url: string;
  screenshotDataUrl?: string;
  createdAt: number;
}

export interface ForkBrowserConsoleEntry {
  level: "log" | "warn" | "error" | "info" | "debug";
  message: string;
  source: string;
  line: number;
  ts: number;
}

export interface ForkBrowserNetworkEntry {
  method: string;
  url: string;
  statusCode: number;
  resourceType: string;
  error?: string;
  ts: number;
}

export interface ForkBrowserLogsResult {
  console: ForkBrowserConsoleEntry[];
  network: ForkBrowserNetworkEntry[];
}

export interface ForkBrowserRegistration {
  tabId: string;
  webContentsId: number;
  url: string;
  title: string;
  /** The tab in front. Agents drive it when they name no page. */
  active: boolean;
}

export interface ForkBrowserOpenTabEvent {
  tabId: string;
  url: string;
  /** Agents open their pages behind what a person is looking at. */
  agent: string;
}

/** A link clicked in the app, or in one of its pages. */
export interface ForkLink {
  url: string;
  /** Keep what is on screen in front. */
  background: boolean;
}

/** The agent using a terminal or a page. It waits while a person holds it. */
export interface ForkDriver {
  name: string;
  held: boolean;
}

/** Where an agent's pointer is, in the page's own pixels. */
export interface ForkBrowserPointer {
  x: number;
  y: number;
  pressed: boolean;
}

/** Width and height of a page. Null fills the tab. */
export type ForkBrowserSize = [number, number] | null;

export type ForkTerminalTargetKind = "local" | "k8s" | "ssh" | "custom";

export interface ForkTerminalTarget {
  /** `local`, `ssh:<host>`, `k8s:<cluster>:<namespace>:<pod>` or `custom:<id>`. */
  id: string;
  label: string;
  kind: ForkTerminalTargetKind;
  detail: string;
}

export interface ForkTerminalSpawnRequest {
  termId: string;
  targetId: string;
  cwd?: string;
  cols?: number;
  rows?: number;
  initialCommand?: string;
}

export interface ForkTerminalSpawnResult {
  ok: boolean;
  error?: string;
  termId: string;
  targetLabel?: string;
  cwd?: string;
}

/** Output is numbered so a view that replays the buffer never draws a chunk twice. */
export interface ForkTerminalData {
  termId: string;
  data: string;
  seq: number;
}

export interface ForkTerminalState {
  /** Name of the program in front, e.g. `zsh` or `vim`. */
  program: string;
  /** A command is running, not just the shell waiting for one. */
  busy: boolean;
  driver: ForkDriver | null;
}

export interface ForkTerminalColors {
  background?: string;
  foreground?: string;
  cursor?: string;
  cursorAccent?: string;
  selectionBackground?: string;
  selectionForeground?: string;
  black?: string;
  red?: string;
  green?: string;
  yellow?: string;
  blue?: string;
  magenta?: string;
  cyan?: string;
  white?: string;
  brightBlack?: string;
  brightRed?: string;
  brightGreen?: string;
  brightYellow?: string;
  brightBlue?: string;
  brightMagenta?: string;
  brightCyan?: string;
  brightWhite?: string;
}

export interface ForkTerminalAppearance {
  fontFamily?: string;
  fontSize?: number;
  cursorStyle?: "block" | "bar" | "underline";
  cursorBlink?: boolean;
  colors: ForkTerminalColors;
}

export interface ForkTerminalSnapshot extends ForkTerminalState {
  exists: boolean;
  running: boolean;
  exitCode: number | null;
  targetLabel: string;
  cwd: string;
  buffer: string;
  /** Number of the last chunk contained in `buffer`. */
  seq: number;
  /** Size the buffer was written for. */
  cols: number;
  rows: number;
}

export interface ForkTerminalOpenTabEvent {
  termId: string;
  targetId: string;
  title?: string;
  cwd?: string;
  /** The name of the agent that asked, when it gave one. */
  agent?: string;
}

type Unsubscribe = () => void;

/** `window.desktopAPI.forkWorkbench`: one definition for the preload and the renderer. */
export interface ForkWorkbenchApi {
  listProjects: () => Promise<ForkProjectEntry[]>;
  resolveProjectSources: (req: ForkResolveProjectRequest) => Promise<ForkProjectEntry[]>;
  fetchRepo: (projectRoot: string) => Promise<{ ok: boolean; error?: string }>;
  addProjectDir: () => Promise<{ ok: boolean; path?: string; cancelled?: boolean }>;

  listDir: (projectRoot: string, relPath: string, ref?: string) => Promise<ForkDirEntry[]>;
  searchFiles: (projectRoot: string, query: string, ref?: string) => Promise<string[]>;
  readFile: (projectRoot: string, relPath: string, ref?: string) => Promise<ForkFileReadResult>;
  grep: (projectRoot: string, query: string, ref?: string) => Promise<ForkGrepResult>;

  listGitRefs: (projectRoot: string) => Promise<ForkGitRefsResult>;
  listChanges: (
    projectRoot: string,
    scope: ForkReviewScope,
    ignoreWhitespace: boolean,
  ) => Promise<ForkChangesResult>;
  readFileDiff: (request: ForkFileDiffRequest) => Promise<ForkFileDiffResult>;
  readStatus: (projectRoot: string) => Promise<ForkStatusMap>;

  /** `repo` is `owner/name`. */
  readPulls: (repo: string, pulls: ForkPullRequest[]) => Promise<ForkPullsResult>;
  /** The files of open pull requests, without the generated ones. Those not on this Mac are left out. */
  readOpenPulls: (repo: string, numbers: number[]) => Promise<OpenPullFiles[]>;
  /** The branches a release goes through, and what each waits for. */
  readBranches: ReadBranches;
  /** Every branch name of a repository, as its remote had them. */
  listBranches: (repo: string) => Promise<string[]>;
  /** What agents did for an issue in their own checkouts. */
  readIssueWork: (identifier: string) => Promise<ForkIssueWork[]>;

  /** This computer's name, and the free space in percent where it keeps the agents' checkouts. */
  readDisk: () => Promise<{ name: string; freePercent: number | null }>;
  listLocalServers: () => Promise<ForkLocalServer[]>;
  registerBrowserTab: (payload: ForkBrowserRegistration) => Promise<{ ok: boolean }>;
  unregisterBrowserTab: (tabId: string) => Promise<{ ok: boolean }>;
  /** Notes kept for this tab, from before it was closed or the app quit. */
  readBrowserAnnotations: (tabId: string) => Promise<ForkBrowserTabAnnotation[]>;
  onBrowserKey: (callback: (payload: { key: ForkBrowserKey }) => void) => Unsubscribe;
  syncBrowserAnnotations: (
    tabId: string,
    annotations: ForkBrowserTabAnnotation[],
  ) => Promise<{ ok: boolean }>;
  getBrowserLogs: (webContentsId: number) => Promise<ForkBrowserLogsResult>;
  onOpenBrowserTab: (callback: (payload: ForkBrowserOpenTabEvent) => void) => Unsubscribe;
  onCloseBrowserTab: (callback: (payload: { tabId: string }) => void) => Unsubscribe;
  /** Take the page from the agent using it, or give it back. */
  holdBrowserTab: (tabId: string, held: boolean) => void;
  onBrowserDriver: (callback: (payload: { tabId: string; driver: ForkDriver | null }) => void) => Unsubscribe;
  onBrowserPointer: (callback: (payload: ForkBrowserPointer & { tabId: string }) => void) => Unsubscribe;
  onBrowserViewport: (callback: (payload: { tabId: string; size: ForkBrowserSize }) => void) => Unsubscribe;
  /** Take the links of this window. Without it they go to the default browser. */
  onOpenLink: (callback: (link: ForkLink) => void) => Unsubscribe;

  tickets: ForkTicketsApi;
  runs: ForkRunsApi;
  pullChecks: ForkPullChecksApi;
  train: TrainApi;
  promises: PromisesApi;
  settings: ForkSettingsApi;

  listTerminalTargets: () => Promise<ForkTerminalTarget[]>;
  listTerminalPods: () => Promise<ForkTerminalTarget[]>;
  addTerminalTarget: (label: string, commandLine: string) => Promise<ForkTerminalTarget>;
  removeTerminalTarget: (id: string) => Promise<void>;
  spawnTerminal: (req: ForkTerminalSpawnRequest) => Promise<ForkTerminalSpawnResult>;
  getTerminalSnapshot: (termId: string) => Promise<ForkTerminalSnapshot>;
  killTerminal: (termId: string) => Promise<{ ok: boolean }>;
  /** The look of the Ghostty installed on this machine. Null without one. */
  getTerminalAppearance: () => Promise<ForkTerminalAppearance | null>;
  /** Take the terminal from the agent driving it, or give it back. */
  holdTerminal: (termId: string, held: boolean) => void;
  writeTerminal: (termId: string, data: string) => void;
  resizeTerminal: (termId: string, cols: number, rows: number) => void;
  onTerminalData: (callback: (payload: ForkTerminalData) => void) => Unsubscribe;
  onTerminalState: (callback: (payload: ForkTerminalState & { termId: string }) => void) => Unsubscribe;
  onTerminalExit: (callback: (payload: { termId: string; exitCode: number }) => void) => Unsubscribe;
  onOpenTerminalTab: (callback: (payload: ForkTerminalOpenTabEvent) => void) => Unsubscribe;
  onCloseTerminalTab: (callback: (payload: { termId: string }) => void) => Unsubscribe;
}
