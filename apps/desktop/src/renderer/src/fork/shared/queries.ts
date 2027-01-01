// Everything the workbench reads from the main process goes through the query
// cache: switching tabs unmounts a page, and coming back must not start over.

import { keepPreviousData, queryOptions } from "@tanstack/react-query";
import {
  FORK_WORKTREE_HEAD,
  type ForkChangedFile,
  type ForkChangesResult,
  type ForkGitRefsResult,
  type ForkPullRequest,
  type ForkReviewScope,
} from "@shared/fork-workbench";

const api = () => window.desktopAPI.forkWorkbench;

/** How often work in progress is looked at again while its view is visible. */
const LIVE_MS = 4000;

export const forkKeys = {
  all: ["fork"] as const,
  repo: (root: string) => ["fork", "repo", root] as const,
  sources: ["fork", "sources"] as const,
};

export const isLive = (scope: ForkReviewScope) =>
  scope.kind === "working" || (scope.kind === "branch" && scope.head === FORK_WORKTREE_HEAD);

export function scopeKey(scope: ForkReviewScope): string {
  if (scope.kind === "working") return `working:${scope.area}`;
  if (scope.kind === "commit") return `commit:${scope.sha}`;
  if (scope.kind === "range") return `range:${scope.base}..${scope.head}`;
  return `branch:${scope.base}...${scope.head}`;
}

export const allSourcesOptions = () =>
  queryOptions({
    queryKey: [...forkKeys.sources, "all"],
    queryFn: () => api().listProjects(),
    staleTime: 30_000,
  });

export const projectSourcesOptions = (repoUrls: string[], localDirs: string[]) =>
  queryOptions({
    queryKey: [...forkKeys.sources, "project", repoUrls, localDirs],
    queryFn: () => api().resolveProjectSources({ repoUrls, localDirs }),
    staleTime: 15_000,
  });

export const refsOptions = (root: string) =>
  queryOptions({
    queryKey: [...forkKeys.repo(root), "refs"],
    queryFn: () => api().listGitRefs(root),
    enabled: Boolean(root),
    staleTime: 10_000,
  });

export const changesOptions = (root: string, scope: ForkReviewScope | null, ignoreWhitespace: boolean) =>
  queryOptions({
    queryKey: [...forkKeys.repo(root), "changes", scope && scopeKey(scope), ignoreWhitespace],
    queryFn: () => api().listChanges(root, scope!, ignoreWhitespace),
    enabled: Boolean(root && scope),
    staleTime: scope && isLive(scope) ? 0 : 30_000,
    refetchInterval: scope && isLive(scope) ? LIVE_MS : false,
  });

/** Commits land and bases move while an issue is open. */
const PULLS_MS = 90_000;

/** The code of pull requests of one repository, `owner/name`. */
export const pullsOptions = (repo: string, pulls: ForkPullRequest[]) =>
  queryOptions({
    queryKey: ["fork", "pulls", repo, pulls],
    queryFn: () => api().readPulls(repo, pulls),
    enabled: pulls.length > 0,
    staleTime: PULLS_MS / 2,
    refetchInterval: pulls.some((pull) => pull.open) ? PULLS_MS : false,
    // GitHub's counts change with each push: keep what was read until the new code is.
    placeholderData: keepPreviousData,
  });

/** The files of the open pull requests of `owner/name`. */
export const openPullsOptions = (repo: string, numbers: number[]) =>
  queryOptions({
    queryKey: ["fork", "pulls", "open", repo, numbers],
    queryFn: () => api().readOpenPulls(repo, numbers),
    enabled: numbers.length > 0,
    staleTime: PULLS_MS / 2,
    refetchInterval: PULLS_MS,
    placeholderData: keepPreviousData,
  });

export const issueWorkOptions = (identifier: string) =>
  queryOptions({
    queryKey: ["fork", "issue-work", identifier],
    queryFn: () => api().readIssueWork(identifier),
    enabled: Boolean(identifier),
    staleTime: LIVE_MS,
    refetchInterval: LIVE_MS * 3,
  });

export const fileDiffOptions = (
  root: string,
  scope: ForkReviewScope,
  ends: Pick<ForkChangesResult, "baseSha" | "headSha">,
  file: ForkChangedFile,
  ignoreWhitespace: boolean,
) =>
  queryOptions({
    // The signature moves with the content, so an answer never goes stale.
    queryKey: [
      ...forkKeys.repo(root),
      "diff",
      scopeKey(scope),
      ends.baseSha,
      ends.headSha,
      file.path,
      file.signature,
      ignoreWhitespace,
    ],
    queryFn: () =>
      api().readFileDiff({
        projectRoot: root,
        scope,
        file: { path: file.path, previousPath: file.previousPath, status: file.status },
        ignoreWhitespace,
      }),
    placeholderData: keepPreviousData,
  });

export const statusOptions = (root: string, enabled: boolean) =>
  queryOptions({
    queryKey: [...forkKeys.repo(root), "status"],
    queryFn: () => api().readStatus(root),
    enabled: enabled && Boolean(root),
    staleTime: 0,
    refetchInterval: LIVE_MS,
  });

export const directoryOptions = (root: string, relPath: string, ref: string) =>
  queryOptions({
    queryKey: [...forkKeys.repo(root), "dir", ref, relPath],
    queryFn: () => api().listDir(root, relPath, ref || undefined),
    staleTime: 5000,
    refetchInterval: ref ? false : LIVE_MS * 2,
  });

export const fileSearchOptions = (root: string, query: string, ref: string) =>
  queryOptions({
    queryKey: [...forkKeys.repo(root), "search", ref, query],
    queryFn: () => api().searchFiles(root, query, ref || undefined),
    enabled: Boolean(root && query.trim()),
    staleTime: 10_000,
    placeholderData: keepPreviousData,
  });

export const grepOptions = (root: string, query: string, ref: string) =>
  queryOptions({
    queryKey: [...forkKeys.repo(root), "grep", ref, query],
    queryFn: () => api().grep(root, query, ref || undefined),
    enabled: Boolean(root && query.trim().length > 1),
    staleTime: 10_000,
    placeholderData: keepPreviousData,
  });

export const fileOptions = (root: string, path: string, ref: string) =>
  queryOptions({
    queryKey: [...forkKeys.repo(root), "file", ref, path],
    queryFn: () => api().readFile(root, path, ref || undefined),
    enabled: Boolean(root && path),
    staleTime: 0,
    refetchInterval: ref ? false : LIVE_MS,
  });

/** The newest branch that is not the base: what a git cache is opened for. */
function newestFeature(refs: ForkGitRefsResult): string | undefined {
  const plain = (name: string) => name.replace(/^origin\//, "");
  const settled = new Set([plain(refs.defaultBase), "HEAD"]);
  return [...refs.localBranches, ...refs.remoteBranches].find((name) => !settled.has(plain(name)));
}

/** Comparisons worth opening on, best first. */
export function scopeCandidates(refs: ForkGitRefsResult): ForkReviewScope[] {
  const candidates: ForkReviewScope[] = [];
  const base = refs.defaultBase;
  if (refs.isBare) {
    const head = newestFeature(refs);
    if (base && head) candidates.push({ kind: "branch", base, head });
  } else {
    const onBase = refs.currentBranch === base.replace(/^origin\//, "");
    // Everything the branch adds, finished or not: what a reviewer asks for first.
    if (base && !onBase && base !== "HEAD") candidates.push({ kind: "branch", base, head: FORK_WORKTREE_HEAD });
    candidates.push({ kind: "working", area: "all" });
  }
  const latest = refs.recentCommits[0];
  if (latest) candidates.push({ kind: "commit", sha: latest.sha });
  return candidates;
}

/** The first comparison that shows something, so a review never opens empty. */
export const initialScopeOptions = (root: string, refs: ForkGitRefsResult | undefined) =>
  queryOptions({
    queryKey: [...forkKeys.repo(root), "initial-scope", refs?.defaultBase, refs?.currentBranch],
    queryFn: async (): Promise<ForkReviewScope> => {
      const candidates = scopeCandidates(refs!);
      for (const scope of candidates) {
        const changes = await api().listChanges(root, scope, false);
        if (changes.ok && changes.files.length > 0) return scope;
      }
      return candidates[0] ?? { kind: "working", area: "all" };
    },
    enabled: Boolean(root && refs?.ok),
  });
