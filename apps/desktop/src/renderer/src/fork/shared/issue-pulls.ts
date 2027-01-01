// The pull requests of an issue, each with its code when it could be read.

import { skipToken, useQueries, useQuery, type InfiniteData } from "@tanstack/react-query";
import { issuePullRequestsOptions, pullRequestDiffOptions } from "@multica/core/github";
import type { GitHubPullRequest, GitHubPullRequestDiffPage } from "@multica/core/types";
import { FORK_WORKTREE_HEAD, type ForkPullCode, type ForkPullRequest } from "@shared/fork-workbench";
import { useReviewStore } from "../review/review-store";
import { allSourcesOptions, pullsOptions } from "./queries";

export interface IssuePull {
  /** `owner/name#12`. */
  key: string;
  pr: GitHubPullRequest;
  open: boolean;
  root: string;
  bare: boolean;
  /** Null until it was read. */
  code: ForkPullCode | null;
  /** Set when GitHub could not be reached: the code may be old. */
  offline: string | null;
}

type ReadCode = Extract<ForkPullCode, { ok: true }>;
export const readCode = (pull: IssuePull | undefined): ReadCode | null => (pull?.code?.ok ? pull.code : null);

export const pullKey = (pr: Pick<GitHubPullRequest, "repo_owner" | "repo_name" | "number">) =>
  `${pr.repo_owner}/${pr.repo_name}#${pr.number}`;
/** What notes and progress on a pull request are filed under. */
export const pullReview = (key: string) => `pr:${key}`;

export const isOpen = (pr: Pick<GitHubPullRequest, "state">) => pr.state !== "merged" && pr.state !== "closed";

const request = (pr: GitHubPullRequest): ForkPullRequest => ({
  number: pr.number,
  branch: pr.branch,
  open: isOpen(pr),
  additions: pr.additions ?? 0,
  deletions: pr.deletions ?? 0,
  changedFiles: pr.changed_files ?? 0,
});

const NO_PULLS: GitHubPullRequest[] = [];

/** Open ones first, in the order the issue lists them. */
export function useIssuePulls(issueId: string): {
  pulls: IssuePull[];
  loading: boolean;
  fetching: boolean;
  error: string | undefined;
} {
  const list = useQuery(issuePullRequestsOptions(issueId));
  const prs = list.data?.pull_requests ?? NO_PULLS;
  const linked = prs.filter((pr) => (pr.provider ?? "github") === "github");
  // Reuse a known target for this revision without downloading patches to discover it.
  const diffs = useQueries({
    queries: linked.map((pr) => ({
      queryKey: pullRequestDiffOptions(pr.workspace_id, issueId, pr.id, pr.diff_head_sha ?? "").queryKey,
      queryFn: skipToken,
      select: (data: InfiniteData<GitHubPullRequestDiffPage>) => data.pages[0]?.base_ref,
    })),
  });
  const scopes = useReviewStore((state) => state.scopes);
  const { data: sources } = useQuery({ ...allSourcesOptions(), enabled: !!linked.length && !!Object.keys(scopes).length });
  const requests = linked.map((pr, index) => {
    const repo = `${pr.repo_owner}/${pr.repo_name}`;
    // A manual comparison applies only to the same repository and head branch.
    const choices = new Set(sources?.flatMap((source) => {
      const scope = scopes[source.path];
      if (source.remoteKey !== repo.toLowerCase() || scope?.kind !== "branch" || !pr.branch) return [];
      const head = scope.head === FORK_WORKTREE_HEAD ? source.branch : scope.head.replace(/^origin\//, "");
      return head === pr.branch ? [scope.base.replace(/^origin\//, "")] : [];
    }));
    const selectedBase = choices.size === 1 ? [...choices][0] : undefined;
    return { repo, pull: { ...request(pr), baseBranch: diffs[index]?.data, selectedBase } };
  });
  const repos = [...Map.groupBy(requests, (item) => item.repo)].map(([repo, items]) => ({
    repo, pulls: items.map((item) => item.pull),
  }));
  const reads = useQueries({ queries: repos.map(({ repo, pulls }) => pullsOptions(repo, pulls)) });

  const pulls = prs
    .map((pr): IssuePull => {
      const at = repos.findIndex(({ repo }) => repo === `${pr.repo_owner}/${pr.repo_name}`);
      const read = reads[at];
      const failed = read?.error ? read.error.message : null;
      const missing = read?.data && !read.data.root ? "No repository on this device has its code." : null;
      return {
        key: pullKey(pr),
        pr,
        open: isOpen(pr),
        root: read?.data?.root ?? "",
        bare: read?.data?.isBare ?? false,
        offline: read?.data?.offline ?? null,
        code:
          read?.data?.pulls.find(({ number }) => number === pr.number) ??
          (missing || failed ? { number: pr.number, ok: false, error: (missing ?? failed)! } : null),
      };
    })
    .sort((a, b) => Number(b.open) - Number(a.open));

  return {
    pulls,
    loading: list.isPending,
    fetching: list.isFetching || reads.some((read) => read.isFetching),
    error: list.error?.message,
  };
}
