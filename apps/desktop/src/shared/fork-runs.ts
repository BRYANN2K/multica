// The app of a pull request, started from its exact commit on this machine.

export const FORK_RUN_CAN = "fork-runs:can";
export const FORK_RUN_LIST = "fork-runs:list";
export const FORK_RUN_START = "fork-runs:start";
export const FORK_RUN_STOP = "fork-runs:stop";
export const FORK_RUN_LOG = "fork-runs:log";
export const FORK_RUNS_EVENT = "fork-runs:changed";

export type ForkRunPhase = "code" | "install" | "start" | "running" | "failed" | "stopped";

export interface ForkRun {
  /** `owner/name#12`. */
  key: string;
  sha: string;
  phase: ForkRunPhase;
  /** Set once it answers. */
  url: string;
  startedAt: number;
  /** Why it is no longer running. */
  reason: string;
}

export interface ForkRunRequest {
  key: string;
  /** The repository on this machine that has the commit. */
  root: string;
  sha: string;
}

export interface ForkRunsApi {
  /** Whether the project says how to start, at this commit. */
  can: (root: string, sha: string) => Promise<boolean>;
  list: () => Promise<ForkRun[]>;
  /** Start it, or start it again on the commit given. */
  start: (request: ForkRunRequest) => Promise<void>;
  stop: (key: string) => Promise<void>;
  log: (key: string) => Promise<string>;
  onChange: (callback: (runs: ForkRun[]) => void) => () => void;
}
