import { derivePullRequestVerdict, type PullRequestVerdict } from "@multica/core/github";
import type { GitHubPullRequest } from "@multica/core/types";
import { useT } from "../../../i18n";

export type ChatT = ReturnType<typeof useT<"chat">>["t"];

/** Where a pull request stands, in a few words. */
export function verdictText(pull: GitHubPullRequest, verdict: PullRequestVerdict, t: ChatT): string {
  const passed = pull.checks_passed ?? 0;
  switch (verdict.kind) {
    case "failed":
      return t(($) => $.pull.failed, { count: verdict.failed, passed });
    case "running":
      return t(($) => $.pull.running, { count: verdict.running, passed });
    case "passed":
      return t(($) => $.pull.passed);
    default:
      return t(($) => $.pull[verdict.kind]);
  }
}

export type PullTone = "good" | "bad" | "busy" | "merged" | "quiet";

const TONE: Record<PullRequestVerdict["kind"], PullTone> = {
  merged: "merged",
  closed: "quiet",
  failed: "bad",
  conflicting: "bad",
  running: "busy",
  behind: "busy",
  blocked: "busy",
  draft: "quiet",
  ready: "good",
  passed: "good",
  no_checks: "quiet",
  unknown: "quiet",
};

export const TONE_TEXT: Record<PullTone, string> = {
  good: "text-success",
  bad: "text-destructive",
  busy: "text-warning",
  merged: "text-pr-merged dark:text-pr-merged-dark",
  quiet: "text-muted-foreground",
};

export function readPull(pull: GitHubPullRequest) {
  const verdict = derivePullRequestVerdict(pull);
  return { verdict, tone: TONE[verdict.kind], isOpen: pull.state === "open" || pull.state === "draft" };
}
