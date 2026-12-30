// Reads the branches a release goes through. It fetches into Multica's own copy
// only, and never pushes, merges or opens anything.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { waitingBetween, type BranchCommit, type ReleaseBranch, type ReleaseBranches } from "@multica/core/projects/branches";
import { gitLine, isBareRepo, runGit } from "./git";
import { repositoryOf, update } from "./pulls";

const DIR = join(homedir(), ".multica");
const READS = join(DIR, "branch-reads.json");
/** Enough for a release that waited for months. */
const MAX_COMMITS = 2000;

const readTimes = async (): Promise<Record<string, number>> => JSON.parse(await readFile(READS, "utf-8").catch(() => "{}")) as Record<string, number>;

async function noteRead(repo: string, at: number): Promise<void> {
  const times = await readTimes().catch(() => ({}));
  await mkdir(DIR, { recursive: true });
  await writeFile(READS, `${JSON.stringify({ ...times, [repo]: at })}\n`, "utf-8");
}

async function commits(root: string, range: string, options: string[]): Promise<BranchCommit[]> {
  const out = await runGit(root, ["log", "-z", `--max-count=${MAX_COMMITS}`, "--format=%s%x1f%b", ...options, range, "--"]);
  return out.split("\0").filter(Boolean).map((one) => {
    const [subject = "", body = ""] = one.split("\x1f");
    return { subject, body };
  });
}

/** The branches of a repository on this disk, as its remote had them when it was last read. */
export async function readBranchesIn(root: string, names: string[]): Promise<ReleaseBranch[]> {
  const found = await Promise.all(
    names.map(async (name) => {
      const line = await gitLine(root, ["log", "-1", "--format=%H %ct", `refs/remotes/origin/${name}`, "--"]);
      const [commit, at] = line?.split(" ") ?? [];
      return commit ? [{ name, commit, at: Number(at) * 1000 }] : [];
    }),
  );
  const branches = found.flat();
  return Promise.all(
    branches.map(async (branch, i): Promise<ReleaseBranch> => {
      const before = branches[i - 1];
      if (!before) return { ...branch, behind: null };
      const [missing, taken] = await Promise.all([
        commits(root, `${branch.commit}..${before.commit}`, ["--first-parent"]),
        commits(root, `${before.commit}..${branch.commit}`, []),
      ]);
      return { ...branch, behind: waitingBetween(missing, taken) };
    }),
  );
}

/** `repo` is `owner/name`. */
export async function readBranches(repo: string, names: string[]): Promise<ReleaseBranches> {
  const root = await repositoryOf(repo);
  if (!root) return { here: false, branches: [], offline: null, readAt: null };
  let offline: string | null = null;
  // A person's own checkout is read as it is.
  if (await isBareRepo(root)) {
    offline = await update(root, []);
    if (!offline) await noteRead(repo, Date.now());
  }
  const times = await readTimes().catch((): Record<string, number> => ({}));
  return { here: true, branches: await readBranchesIn(root, names), offline, readAt: times[repo] ?? null };
}
