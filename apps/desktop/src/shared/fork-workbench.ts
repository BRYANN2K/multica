// Fork-only IPC channels and types for the Orca-style Desktop Workbench
// (Standalone Browser tabs + Agent Browser Bridge + Project Files + Local Git Diffs).

export const FORK_WORKBENCH_LIST_PROJECTS = "fork-workbench:list-projects";
export const FORK_WORKBENCH_ADD_PROJECT = "fork-workbench:add-project";
export const FORK_WORKBENCH_LIST_DIR = "fork-workbench:list-dir";
export const FORK_WORKBENCH_SEARCH_FILES = "fork-workbench:search-files";
export const FORK_WORKBENCH_READ_FILE = "fork-workbench:read-file";
export const FORK_WORKBENCH_GIT_DIFF = "fork-workbench:git-diff";
export const FORK_WORKBENCH_BURNER_PREVIEWS = "fork-workbench:burner-previews";

export const FORK_BROWSER_REGISTER_TAB = "fork-browser:register-tab";
export const FORK_BROWSER_UNREGISTER_TAB = "fork-browser:unregister-tab";
export const FORK_BROWSER_SYNC_ANNOTATIONS = "fork-browser:sync-annotations";
export const FORK_BROWSER_OPEN_TAB_EVENT = "fork-browser:open-tab";
export const FORK_BROWSER_CLOSE_TAB_EVENT = "fork-browser:close-tab";
export const FORK_BROWSER_GET_LOGS = "fork-browser:get-logs";

export interface ForkProjectEntry {
  name: string;
  path: string;
  isGitRepo: boolean;
  branch: string | null;
  source: "custom" | "projects";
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

export type ForkGitDiffMode = "working" | "branch";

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
