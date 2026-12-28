// Finds the folders the workbench can open: saved folders, local projects,
// agent worktrees and Multica's bare git caches.

import { mkdir, readdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { ForkProjectEntry, ForkResolveProjectRequest } from "../../shared/fork-workbench";
import { runGit } from "./git";

const CONFIG_PATH = join(homedir(), ".multica", "fork-workbench.json");
const PROBE_CONCURRENCY = 8;
const MAX_WORKTREES = 40;
/** Several views ask at once when a project opens; they share one scan. */
const SCAN_TTL_MS = 4000;

async function readSavedDirs(): Promise<string[]> {
  try {
    const parsed = JSON.parse(await readFile(CONFIG_PATH, "utf-8")) as { customDirs?: unknown };
    return Array.isArray(parsed.customDirs)
      ? parsed.customDirs.filter((dir): dir is string => typeof dir === "string" && dir.startsWith("/"))
      : [];
  } catch {
    return [];
  }
}

export async function saveCustomDir(dir: string): Promise<string> {
  const chosen = await realpath(dir);
  const dirs = new Set(await readSavedDirs());
  dirs.add(chosen);
  await mkdir(join(homedir(), ".multica"), { recursive: true });
  await writeFile(CONFIG_PATH, `${JSON.stringify({ customDirs: [...dirs] }, null, 2)}\n`, "utf-8");
  invalidateSources();
  return chosen;
}

/** `owner/repo` of an https or ssh remote, lowercased. */
export function repoKey(url: string | null | undefined): string | null {
  const match = url?.trim().match(/[:/]([^/:]+\/[^/]+?)(?:\.git)?\/?$/);
  return match ? match[1]!.toLowerCase() : null;
}

async function names(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch {
    return [];
  }
}

async function visibleDirs(dir: string): Promise<string[]> {
  return (await names(dir)).filter((name) => !name.startsWith(".")).map((name) => join(dir, name));
}

export async function mapLimit<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = Array.from({ length: items.length });
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(PROBE_CONCURRENCY, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await run(items[index]!);
      }
    }),
  );
  return results;
}

async function probe(dir: string) {
  const line = (args: string[]) =>
    runGit(dir, args, { timeoutMs: 3000 }).then(
      (out) => out.trim() || null,
      () => null,
    );
  const bare = await line(["rev-parse", "--is-bare-repository"]);
  if (bare === null) return { isGitRepo: false, isBare: false, branch: null, remoteKey: null };
  const [branch, remote] = await Promise.all([
    line(["symbolic-ref", "--quiet", "--short", "HEAD"]),
    line(["config", "--get", "remote.origin.url"]),
  ]);
  return { isGitRepo: true, isBare: bare === "true", branch, remoteKey: repoKey(remote) };
}

interface Candidate {
  path: string;
  source: ForkProjectEntry["source"];
  name?: string;
  worktreeTask?: string;
  updatedAt?: number;
}

/** `<root>/<workspace>/<issue>-<hash>/workdir` is a checkout, or holds several. */
async function worktreeCandidates(root: string): Promise<Candidate[]> {
  const taskDirs = (await Promise.all((await visibleDirs(root)).map(visibleDirs))).flat();
  const found = await mapLimit(taskDirs, async (taskDir): Promise<Candidate[]> => {
    const workdir = join(taskDir, "workdir");
    let updatedAt: number;
    try {
      updatedAt = (await stat(workdir)).mtimeMs;
    } catch {
      return [];
    }
    const worktreeTask = basename(taskDir).match(/^([a-z][a-z0-9]*-\d+)-/i)?.[1]?.toUpperCase();
    const hasGit = async (dir: string) => (await names(dir)).includes(".git");
    const checkouts = (await hasGit(workdir)) ? [workdir] : [];
    if (checkouts.length === 0) {
      for (const child of await visibleDirs(workdir)) if (await hasGit(child)) checkouts.push(child);
    }
    return checkouts.map((path) => ({ path, source: "worktree", worktreeTask, updatedAt }));
  });
  return found.flat();
}

const workspaceRoots = async () =>
  (await names(homedir())).filter((name) => name.startsWith("multica_workspaces")).map((name) => join(homedir(), name));

/** The checkouts agents made for one issue, last used first. */
export async function worktreesOf(identifier: string): Promise<string[]> {
  const found = (await Promise.all((await workspaceRoots()).map(worktreeCandidates))).flat();
  return found
    .filter((candidate) => candidate.worktreeTask === identifier.toUpperCase())
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .map((candidate) => candidate.path);
}

async function bareCandidates(root: string): Promise<Candidate[]> {
  const workspaces = await visibleDirs(join(root, ".repos"));
  return (await Promise.all(workspaces.map(visibleDirs)))
    .flat()
    .filter((path) => path.endsWith(".git"))
    .map((path) => ({
      path,
      source: "bare",
      name: basename(path).replace(/(-[0-9a-f]{12})?\.git$/i, ""),
    }));
}

/** Null when the folder is gone or is not a folder. */
async function toEntry(candidate: Candidate): Promise<ForkProjectEntry | null> {
  try {
    const path = await realpath(candidate.path);
    if (!(await stat(path)).isDirectory()) return null;
    const git = await probe(path);
    return {
      ...candidate,
      ...git,
      path,
      name: candidate.name ?? basename(path),
      source: git.isBare ? "bare" : candidate.source,
    };
  } catch {
    return null;
  }
}

async function scan(): Promise<ForkProjectEntry[]> {
  const home = homedir();
  const agentRoots = await workspaceRoots();
  const [saved, local, worktrees, bare] = await Promise.all([
    readSavedDirs(),
    visibleDirs(join(home, "Documents", "Projects")),
    Promise.all(agentRoots.map(worktreeCandidates)),
    Promise.all(agentRoots.map(bareCandidates)),
  ]);
  const candidates: Candidate[] = [
    ...saved.map((path): Candidate => ({ path, source: "custom" })),
    { path: join(home, "Documents", "obsidian-vault"), source: "projects" },
    ...local
      // Another tool owns this checkout and rewrites it while it runs.
      .filter((path) => basename(path) !== "doop")
      .map((path): Candidate => ({ path, source: "projects" })),
    ...worktrees
      .flat()
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
      .slice(0, MAX_WORKTREES),
    ...bare.flat(),
  ];

  const probed = await mapLimit(candidates, toEntry);
  const seen = new Set<string>();
  const entries = probed.filter((entry): entry is ForkProjectEntry => {
    if (!entry || seen.has(entry.path)) return false;
    seen.add(entry.path);
    return true;
  });
  const rank = { custom: 0, projects: 1, worktree: 2, bare: 3 } as const;
  return entries.sort(
    (a, b) =>
      rank[a.source] - rank[b.source] ||
      (b.updatedAt ?? 0) - (a.updatedAt ?? 0) ||
      a.name.localeCompare(b.name),
  );
}

let cached: { at: number; entries: Promise<ForkProjectEntry[]> } | null = null;

export function invalidateSources(): void {
  cached = null;
}

export function listSources(): Promise<ForkProjectEntry[]> {
  if (!cached || Date.now() - cached.at > SCAN_TTL_MS) cached = { at: Date.now(), entries: scan() };
  return cached.entries;
}

/** Only what belongs to a Multica project: its folders, or checkouts of its repositories. */
export function matchSources(
  entries: ForkProjectEntry[],
  repoUrls: string[],
  localDirs: string[],
): ForkProjectEntry[] {
  const keys = new Set(repoUrls.map(repoKey).filter((key): key is string => key !== null));
  const dirs = new Set(localDirs);
  return entries.filter(
    (entry) => dirs.has(entry.path) || (entry.remoteKey != null && keys.has(entry.remoteKey)),
  );
}

export async function resolveProjectSources(req: ForkResolveProjectRequest): Promise<ForkProjectEntry[]> {
  const localDirs = await Promise.all((req.localDirs ?? []).map((dir) => realpath(dir).catch(() => dir)));
  const entries = await listSources();
  const known = new Set(entries.map((entry) => entry.path));
  // A project can point at any folder, not only at the ones the scan looks in.
  const elsewhere = await mapLimit(
    [...new Set(localDirs)].filter((path) => !known.has(path)),
    (path) => toEntry({ path, source: "projects" }),
  );
  return matchSources(
    [...elsewhere.filter((entry) => entry !== null), ...entries],
    req.repoUrls ?? [],
    localDirs,
  );
}
