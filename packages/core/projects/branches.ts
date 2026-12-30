// Where the code of a project is: the branches a release goes through, and what
// each one has not received from the one before.

import type { Issue, ProjectResource } from "../types";

export interface WaitingPull {
  number: number;
  title: string;
}

export interface ReleaseBranch {
  name: string;
  commit: string;
  /** When its last commit arrived, in milliseconds. */
  at: number;
  /** What the branch before it holds and this one does not. Null for the first one. */
  behind: { pulls: WaitingPull[]; others: number } | null;
}

export interface ReleaseBranches {
  /** The repository is on this computer. */
  here: boolean;
  /** Those that exist, in the order of a release. */
  branches: ReleaseBranch[];
  /** Why the last look at the remote failed. */
  offline: string | null;
  /** When the remote was last read. Null when nobody knows. */
  readAt: number | null;
}

export type ReadBranches = (repo: string, names: string[]) => Promise<ReleaseBranches>;

export const branchNames = (text: string): string[] => [...new Set(text.split(",").map((name) => name.trim()).filter(Boolean))];

/** `owner/name` of a GitHub address, however it is written. */
export function repoOf(url: string): string | null {
  const [, repo] = /github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url.trim()) ?? [];
  return repo ?? null;
}

export function reposIn(resources: readonly Pick<ProjectResource, "resource_type" | "resource_ref">[]): string[] {
  const repos = resources.flatMap(({ resource_type, resource_ref }) => {
    const url = (resource_ref as { url?: unknown }).url;
    const repo = resource_type === "github_repo" && typeof url === "string" ? repoOf(url) : null;
    return repo ? [repo] : [];
  });
  return [...new Map(repos.map((repo) => [repo.toLowerCase(), repo])).values()];
}

/** The pull request a commit came from: `Merge pull request #12` or `Title (#12)`. */
export function pullOf(subject: string, body = ""): WaitingPull | null {
  const merged = /^Merge pull request #(\d+)\b/.exec(subject);
  if (merged) return { number: Number(merged[1]), title: body.trim().split("\n")[0] || subject };
  const squashed = /^(.*\S)\s*\(#(\d+)\)$/.exec(subject.trim());
  return squashed && { number: Number(squashed[2]), title: squashed[1]! };
}

/** Every pull request a message names. A release that was squashed names those it took. */
export const pullsNamed = (message: string): number[] => [...message.matchAll(/(?<![\w/])#(\d+)\b/g)].map((m) => Number(m[1]));

export interface BranchCommit {
  subject: string;
  body: string;
}

/** What waits between two branches, without what the second one already took under other commits. */
export function waitingBetween(missing: readonly BranchCommit[], taken: readonly BranchCommit[]): NonNullable<ReleaseBranch["behind"]> {
  const known = new Set(taken.flatMap(({ subject, body }) => pullsNamed(`${subject}\n${body}`)));
  const pulls = new Map<number, WaitingPull>();
  let others = 0;
  for (const { subject, body } of missing) {
    const pull = pullOf(subject, body);
    if (!pull) others++;
    else if (!known.has(pull.number)) pulls.set(pull.number, pull);
  }
  return { pulls: [...pulls.values()], others };
}

/** Marks the card that carries a promotion, so that a second one is not made. */
export const PROMOTION_KEY = "promotion";
export const promotionOf = (repo: string, from: string, to: string): string => `${repo.toLowerCase()} ${from} ${to}`;
export const isPromotion = (issue: Pick<Issue, "metadata">, promotion: string): boolean => issue.metadata?.[PROMOTION_KEY] === promotion;
