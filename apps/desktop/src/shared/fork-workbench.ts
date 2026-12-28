// Fork-only IPC channels and types for the Orca-style Desktop Workbench:
// - Right-docked Project Files panel + Full-page File viewer tab
// - Local & Worktree Git Diffs (Working tree, Branch vs Base, Commit)
// - Standalone Browser tabs + Agent Browser Bridge
// - Dynamic Interactive Terminals (Local / K8s / SSH / Custom) + Agent Terminal Bridge

export const FORK_WORKBENCH_LIST_PROJECTS = "fork-workbench:list-projects";
export const FORK_WORKBENCH_RESOLVE_PROJECT = "fork-workbench:resolve-project";
export const FORK_WORKBENCH_FETCH_REPO = "fork-workbench:fetch-repo";
export const FORK_WORKBENCH_ADD_PROJECT = "fork-workbench:add-project";
export const FORK_WORKBENCH_LIST_DIR = "fork-workbench:list-dir";
export const FORK_WORKBENCH_SEARCH_FILES = "fork-workbench:search-files";
export const FORK_WORKBENCH_READ_FILE = "fork-workbench:read-file";
export const FORK_WORKBENCH_LIST_REFS = "fork-workbench:list-refs";
export const FORK_WORKBENCH_GIT_DIFF = "fork-workbench:git-diff";
export const FORK_WORKBENCH_BURNER_PREVIEWS = "fork-workbench:burner-previews";

export const FORK_BROWSER_REGISTER_TAB = "fork-browser:register-tab";
export const FORK_BROWSER_UNREGISTER_TAB = "fork-browser:unregister-tab";
export const FORK_BROWSER_SYNC_ANNOTATIONS = "fork-browser:sync-annotations";
export const FORK_BROWSER_OPEN_TAB_EVENT = "fork-browser:open-tab";
export const FORK_BROWSER_CLOSE_TAB_EVENT = "fork-browser:close-tab";
export const FORK_BROWSER_GET_LOGS = "fork-browser:get-logs";

export const FORK_TERMINAL_LIST_TARGETS = "fork-terminal:list-targets";
export const FORK_TERMINAL_ADD_TARGET = "fork-terminal:add-target";
export const FORK_TERMINAL_SPAWN = "fork-terminal:spawn";
export const FORK_TERMINAL_WRITE = "fork-terminal:write";
export const FORK_TERMINAL_RESIZE = "fork-terminal:resize";
export const FORK_TERMINAL_KILL = "fork-terminal:kill";
export const FORK_TERMINAL_GET_BUFFER = "fork-terminal:get-buffer";
export const FORK_TERMINAL_DATA_EVENT = "fork-terminal:data";
export const FORK_TERMINAL_EXIT_EVENT = "fork-terminal:exit";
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
  worktreeTask?: string;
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
  fullPath: string;
  binary?: boolean;
  truncated?: boolean;
  size: number;
  lineCount: number;
  content: string;
}

export type ForkGitDiffMode = "working" | "branch" | "commit";

export interface ForkGitCommitEntry {
  sha: string;
  shortSha: string;
  subject: string;
  relativeDate: string;
}

export interface ForkGitRefsResult {
  ok: boolean;
  error?: string;
  currentBranch: string;
  defaultBase: string;
  localBranches: string[];
  remoteBranches: string[];
  recentCommits: ForkGitCommitEntry[];
}

export interface ForkGitDiffFile {
  path: string;
  previousPath?: string;
  status: "M" | "A" | "D" | "R" | "?";
  additions: number;
  deletions: number;
  binary: boolean;
  patch: string;
}

export interface ForkGitDiffResult {
  ok: boolean;
  error?: string;
  mode: ForkGitDiffMode;
  branch: string;
  baseRef: string;
  headRef: string;
  headSha: string;
  files: ForkGitDiffFile[];
}

export interface ForkBurnerPreview {
  name: string;
  url: string;
  port: number;
  status: string;
}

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

export interface ForkBrowserOpenTabEvent {
  tabId: string;
  url: string;
}

export type ForkTerminalTargetKind = "local" | "k8s" | "ssh" | "custom";

export interface ForkTerminalTarget {
  id: string;
  label: string;
  kind: ForkTerminalTargetKind;
  detail: string;
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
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

export interface ForkTerminalOpenTabEvent {
  termId: string;
  targetId: string;
  title?: string;
  cwd?: string;
}
