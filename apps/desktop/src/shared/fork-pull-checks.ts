// The checks of a pull request named in a chat, between the window and the
// process that asks GitHub.

export const FORK_PULL_CHECKS_FAILED = "fork-pull-checks:failed";
export const FORK_PULL_CHECKS_RERUN = "fork-pull-checks:rerun";

export interface ForkFailedCheck {
  name: string;
  url: string;
  /** The end of its log. Empty when it has none that can be read. */
  log: string;
}

export interface ForkPullChecksApi {
  /** What failed on a commit of `owner/name`, with the last lines of each. */
  failed: (repo: string, sha: string, lines: number) => Promise<ForkFailedCheck[]>;
  /** Runs again only what failed. */
  rerun: (repo: string, sha: string) => Promise<void>;
}
