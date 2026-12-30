"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { GitHubPullRequest } from "@multica/core/types";

export interface FailedCheck {
  name: string;
  url: string;
  /** The end of its log. Empty when it has none that can be read. */
  log: string;
}

/** What the desktop app adds to a pull request in a chat. The web app has none of it. */
export interface PullHost {
  /** Reads its changes in the app. Without it, its page on GitHub opens. */
  openDiff?: (pull: GitHubPullRequest) => Promise<void>;
  /** The checks that failed on a commit, with the last lines of each. */
  readFailures?: (repo: string, sha: string, lines: number) => Promise<FailedCheck[]>;
  /** Runs again only what failed. */
  rerunFailed?: (repo: string, sha: string) => Promise<void>;
}

const NO_HOST: PullHost = {};
const PullHostContext = createContext<PullHost>(NO_HOST);

export function PullHostProvider({ value, children }: { value: PullHost; children: ReactNode }) {
  return <PullHostContext.Provider value={value}>{children}</PullHostContext.Provider>;
}

export const usePullHost = (): PullHost => useContext(PullHostContext);
