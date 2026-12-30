// The code behind an issue: its pull requests, read from a repository already
// on this machine, and what agents did for it that no pull request shows yet.

import { createHash } from "node:crypto";
import { access, realpath } from "node:fs/promises";
import { basename, resolve } from "node:path";
import type {
  ForkChangedFile,
  ForkIssueWork,
  ForkPullCode,
  ForkPullRequest,
  ForkPullsResult,
} from "../../shared/fork-workbench";
import { DIFF_FLAGS, defaultBaseRef, gitLine, isBareRepo, listChanges, readStatus, runGit } from "./git";
import { listSources, mapLimit, repoKey, worktreesOf } from "./sources";

/** Branches pull requests usually go to. The remote's default one comes first. */
const USUAL_BASES = ["dev", "develop", "main", "master", "staging"];

const pullRef = (number: number) => `refs/multica/pull/${number}`;
const lines = (out: string) => out.split("\n").filter(Boolean);

const roots = new Map<string, string>();

/** Multica's own cache when there is one: it can be updated without touching a checkout. */
export async function repositoryOf(repo: string): Promise<string> {
  const known = roots.get(repo);
  if (known && (await access(known).then(() => true, () => false))) return known;
  const key = repoKey(`https://github.com/${repo}`);
  const holders = (await listSources()).filter((source) => source.remoteKey === key);
  const root = (holders.find((source) => source.isBare) ?? holders[0])?.path ?? "";
  if (root) roots.set(repo, root);
  return root;
}

const updates = new Map<string, Promise<string | null>>();

/** Ask GitHub for the latest commits. One at a time per repository. */
export function update(root: string, pulls: ForkPullRequest[]): Promise<string | null> {
  const running = updates.get(root);
  const next = (running ?? Promise.resolve(null)).then(async () => {
    const missing = await Promise.all(
      pulls.map(async ({ number, open }) => open || !(await gitLine(root, ["rev-parse", "--verify", "--quiet", pullRef(number)]))),
    );
    const fetch = ["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--no-auto-gc", "origin"];
    try {
      await runGit(
        root,
        [
          ...fetch,
          "+refs/heads/*:refs/remotes/origin/*",
          ...pulls.filter((_, i) => missing[i]).map(({ number }) => `+refs/pull/${number}/head:${pullRef(number)}`),
        ],
        { timeoutMs: 60_000 },
      );
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  });
  updates.set(root, next);
  void next.finally(() => updates.get(root) === next && updates.delete(root));
  return next;
}

async function commitOf(root: string, refs: string[]): Promise<string | null> {
  for (const ref of refs) {
    const sha = await gitLine(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    if (sha) return sha;
  }
  return null;
}

/**
 * Where a pull request left its base. Once merged with a merge commit the base
 * holds all of it, so look from just before that commit.
 */
async function forkPoint(root: string, base: string, head: string): Promise<string | null> {
  const shared = await gitLine(root, ["merge-base", base, head]);
  if (shared !== head) return shared;
  const [merge] = lines(
    await runGit(root, ["rev-list", "--first-parent", "--ancestry-path", "--merges", "--reverse", `${head}..${base}`]).catch(() => ""),
  );
  const before = merge && (await gitLine(root, ["merge-base", `${merge}^1`, head]));
  return before && before !== head ? before : null;
}

async function baseBranches(root: string): Promise<string[]> {
  const remoteHead = await gitLine(root, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  const names = [...new Set([remoteHead?.replace(/^origin\//, "") ?? "", ...USUAL_BASES])].filter(Boolean);
  const known = await Promise.all(names.map((name) => commitOf(root, [`refs/remotes/origin/${name}`])));
  return names.filter((_, i) => known[i]);
}

/**
 * Give each file a signature made of the lines the pull request changes. Taking
 * the base in again moves everything else, and asks nobody to read twice.
 */
async function signPatch(root: string, files: ForkChangedFile[], base: string, head: string): Promise<void> {
  const patch = await runGit(root, ["diff", ...DIFF_FLAGS, base, head, "--"]);
  const parts = patch.split(/^(?=diff --git )/m).filter(Boolean);
  // Both lists come from the same comparison, in the same order.
  const byPath = [...files].sort((a, b) => (a.path < b.path ? -1 : 1));
  if (parts.length !== byPath.length) return;
  byPath.forEach((file, i) => {
    const hunks = parts[i]!.split(/^@@ .*$/m).slice(1);
    if (hunks.length === 0) return;
    const changed = hunks.flatMap((hunk) => hunk.split("\n").filter((line) => /^[+-]/.test(line)));
    file.signature = createHash("sha1").update(`${file.previousPath ?? ""}\n${changed.join("\n")}`).digest("hex").slice(0, 16);
  });
}

/** Names of the files a merge would stop on. */
async function conflictsOf(root: string, base: string, head: string): Promise<string[] | null> {
  try {
    const out = await runGit(root, ["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", base, head], { okCodes: [1] });
    return [...new Set(out.split("\0").slice(1).filter(Boolean))];
  } catch {
    return null;
  }
}

/** What was read, until its commits or its base move. */
const cache = new Map<string, ForkPullCode>();
const MAX_CACHED = 200;

async function readPull(root: string, isBare: boolean, bases: string[], pull: ForkPullRequest): Promise<ForkPullCode> {
  const { number, branch } = pull;
  const head = await commitOf(root, [
    pullRef(number),
    ...(branch ? [`refs/remotes/origin/${branch}`, `refs/heads/${branch}`] : []),
  ]);
  if (!head) return { number, ok: false, error: "Its commits are not on this Mac yet." };

  const tips = await Promise.all(bases.map((name) => commitOf(root, [`refs/remotes/origin/${name}`])));
  const { open, additions, deletions, changedFiles } = pull;
  const key = JSON.stringify([root, number, head, tips, open, additions, deletions, changedFiles]);
  const cached = cache.get(key);
  if (cached) return cached;

  // GitHub's list does not say which branch a pull request goes to. The right
  // one gives the same count as GitHub, or leaves the fewest commits to merge.
  let best: { name: string; base: string; files: ForkChangedFile[]; distance: number } | null = null;
  for (const name of bases.filter((candidate) => candidate !== branch)) {
    const base = await forkPoint(root, `refs/remotes/origin/${name}`, head);
    if (!base) continue;
    const { ok, files } = await listChanges(root, { kind: "range", base, head });
    if (!ok) continue;
    const sum = (key: "additions" | "deletions") => files.reduce((total, file) => total + file[key], 0);
    const same = files.length === changedFiles && sum("additions") === additions && sum("deletions") === deletions;
    const distance = same ? -1 : Number(await gitLine(root, ["rev-list", "--count", `${base}..${head}`]));
    if (!best || distance < best.distance) best = { name, base, files, distance };
    if (same) break;
  }
  if (!best) return { number, ok: false, error: "The branch it goes to is not on this Mac." };

  await signPatch(root, best.files, best.base, head);
  const code: ForkPullCode = {
    number,
    ok: true,
    baseSha: best.base,
    headSha: head,
    baseBranch: best.name,
    files: best.files,
    // Trying a merge writes to the repository: only in Multica's own copy.
    conflicts: open && isBare ? await conflictsOf(root, `refs/remotes/origin/${best.name}`, head) : null,
  };
  if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!);
  cache.set(key, code);
  return code;
}

/** `repo` is `owner/name`. */
export async function readPulls(repo: string, pulls: ForkPullRequest[]): Promise<ForkPullsResult> {
  const root = await repositoryOf(repo);
  return root ? readPullsIn(root, pulls) : { root, isBare: false, offline: null, pulls: [] };
}

export async function readPullsIn(root: string, pulls: ForkPullRequest[]): Promise<ForkPullsResult> {
  const isBare = await isBareRepo(root);
  const offline = isBare ? await update(root, pulls) : null;
  const bases = await baseBranches(root);
  const read = await mapLimit(pulls, (pull) =>
    readPull(root, isBare, bases, pull).catch((error: unknown): ForkPullCode => ({
      number: pull.number,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    })),
  );
  return { root, isBare, offline, pulls: read };
}

/** Every branch a checkout has been on, the current one first. */
async function visitedBranches(root: string, current: string): Promise<string[]> {
  const moves = lines(await runGit(root, ["log", "-g", "--format=%gs", "-n", "300", "HEAD", "--"]).catch(() => ""));
  const names = moves.flatMap((move) => /^checkout: moving from (\S+) to (\S+)$/.exec(move)?.slice(1).reverse() ?? []);
  return [...new Set([current, ...names])].filter(Boolean).slice(0, 30);
}

export async function readCheckout(path: string): Promise<ForkIssueWork | null> {
  const root = await realpath(resolve(path));
  const branch = (await gitLine(root, ["symbolic-ref", "--quiet", "--short", "HEAD"])) ?? "";
  const base = await defaultBaseRef(root, branch);
  const [status, visited] = await Promise.all([readStatus(root), visitedBranches(root, branch)]);
  const settled = new Set([base.replace(/^origin\//, ""), ...USUAL_BASES]);
  const branches = await Promise.all(
    visited
      .filter((name) => !settled.has(name))
      .map(async (name) => ({
        name,
        // A commit id is not a branch; neither is one deleted since.
        commits: Number((await gitLine(root, ["rev-list", "--count", `${base}..refs/heads/${name}`, "--"])) ?? 0),
      })),
  );
  return {
    root,
    name: basename(root),
    branch,
    base,
    uncommitted: Object.keys(status).length,
    branches: branches.filter(({ commits }) => commits > 0),
  };
}

export async function readIssueWork(identifier: string): Promise<ForkIssueWork[]> {
  const checkouts = await worktreesOf(identifier);
  const read = await Promise.all(checkouts.map((path) => readCheckout(path).catch(() => null)));
  return read.filter((work): work is ForkIssueWork => work !== null);
}
