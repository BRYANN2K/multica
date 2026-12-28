// Fork-only Electron main handlers for the Orca-style Project Files,
// Worktree + Local + Bare-Cache Git Diffs, Git Refs, and live Burner preview discovery.
// Strictly read-only on project files; uses execFile (never shell) for git/sbx.

import { BrowserWindow, dialog, ipcMain } from "electron";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  mkdir,
  readdir,
  readFile,
  realpath,
  stat,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, relative, resolve, sep } from "node:path";
import {
  FORK_WORKBENCH_ADD_PROJECT,
  FORK_WORKBENCH_BURNER_PREVIEWS,
  FORK_WORKBENCH_FETCH_REPO,
  FORK_WORKBENCH_GIT_DIFF,
  FORK_WORKBENCH_LIST_DIR,
  FORK_WORKBENCH_LIST_PROJECTS,
  FORK_WORKBENCH_LIST_REFS,
  FORK_WORKBENCH_READ_FILE,
  FORK_WORKBENCH_RESOLVE_PROJECT,
  FORK_WORKBENCH_SEARCH_FILES,
  type ForkBurnerPreview,
  type ForkDirEntry,
  type ForkFileReadResult,
  type ForkGitCommitEntry,
  type ForkGitDiffFile,
  type ForkGitDiffMode,
  type ForkGitDiffResult,
  type ForkGitRefsResult,
  type ForkProjectEntry,
  type ForkResolveProjectRequest,
} from "../shared/fork-workbench";

const execFileAsync = promisify(execFile);

const CONFIG_PATH = join(homedir(), ".multica", "fork-workbench.json");
const MAX_READ_BYTES = 512 * 1024;
const MAX_GIT_BUFFER = 16 * 1024 * 1024;
const SAFE_REF_RE = /^[A-Za-z0-9._/~^@-]+$/;

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "out",
  ".next",
  ".turbo",
  ".cache",
  ".vite",
  ".nuxt",
  "target",
  "__pycache__",
  ".venv",
  "venv",
  ".pytest_cache",
  ".ruff_cache",
  "coverage",
  ".pnpm-store",
]);

interface SavedWorkbenchConfig {
  customDirs?: string[];
}

async function loadSavedDirs(): Promise<string[]> {
  try {
    const raw = await readFile(CONFIG_PATH, "utf-8");
    const parsed = JSON.parse(raw) as SavedWorkbenchConfig;
    return Array.isArray(parsed.customDirs)
      ? parsed.customDirs.filter((d): d is string => typeof d === "string" && d.startsWith("/"))
      : [];
  } catch {
    return [];
  }
}

async function saveCustomDirs(dirs: string[]): Promise<void> {
  await mkdir(join(homedir(), ".multica"), { recursive: true });
  await writeFile(
    CONFIG_PATH,
    JSON.stringify({ customDirs: [...new Set(dirs)] }, null, 2) + "\n",
    "utf-8",
  );
}

async function runGit(cwd: string, args: string[], timeoutMs = 15_000): Promise<string> {
  const { stdout } = await execFileAsync("git", ["--no-pager", ...args], {
    cwd,
    timeout: timeoutMs,
    maxBuffer: MAX_GIT_BUFFER,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return stdout;
}

async function runGitBuffer(cwd: string, args: string[], timeoutMs = 15_000): Promise<Buffer> {
  const { stdout } = await execFileAsync("git", ["--no-pager", ...args], {
    cwd,
    timeout: timeoutMs,
    maxBuffer: MAX_GIT_BUFFER,
    encoding: "buffer",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return stdout;
}

function normalizeRepoKey(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  // Matches https://github.com/owner/repo(.git) or git@github.com:owner/repo(.git)
  const m = trimmed.match(/[:/]([^/:]+\/[^/]+?)(?:\.git)?\/?$/);
  return m ? m[1]!.toLowerCase() : null;
}

function sanitizeGitRef(ref: string | undefined, fallback: string): string {
  const clean = (ref ?? "").trim();
  if (!clean) return fallback;
  if (!SAFE_REF_RE.test(clean) || clean.startsWith("-")) {
    throw new Error(`Invalid git ref: ${clean}`);
  }
  return clean;
}

async function probeGitRepo(dir: string): Promise<{
  isGitRepo: boolean;
  isBare: boolean;
  branch: string | null;
  remoteKey: string | null;
}> {
  try {
    const bareOut = (await runGit(dir, ["rev-parse", "--is-bare-repository"], 2000)).trim();
    const isBare = bareOut === "true";
    let branch: string | null = null;
    try {
      branch = (await runGit(dir, ["rev-parse", "--abbrev-ref", "HEAD"], 2000)).trim() || null;
    } catch {
      branch = null;
    }
    let remoteKey: string | null = null;
    try {
      const origin = (await runGit(dir, ["remote", "get-url", "origin"], 2000)).trim();
      remoteKey = normalizeRepoKey(origin);
    } catch {
      remoteKey = null;
    }
    return { isGitRepo: true, isBare, branch, remoteKey };
  } catch {
    return { isGitRepo: false, isBare: false, branch: null, remoteKey: null };
  }
}

async function isBareRepo(projectRoot: string): Promise<boolean> {
  try {
    return (await runGit(projectRoot, ["rev-parse", "--is-bare-repository"], 2000)).trim() === "true";
  } catch {
    return false;
  }
}

async function resolveDefaultBrowseRef(cwd: string): Promise<string> {
  for (const ref of ["HEAD", "dev", "main", "master", "origin/dev", "origin/main", "origin/master"]) {
    try {
      await runGit(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{tree}`], 2000);
      return ref;
    } catch {
      // try next
    }
  }
  const refs = (
    await runGit(cwd, ["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads", "refs/remotes/origin"])
  )
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s && s !== "origin/HEAD");
  return refs[0] || "HEAD";
}

async function assertContainedPath(projectRoot: string, relPath: string): Promise<string> {
  const rootReal = await realpath(resolve(projectRoot));
  const targetAbs = resolve(rootReal, relPath || ".");
  const targetReal = await realpath(targetAbs);
  if (targetReal !== rootReal && !targetReal.startsWith(rootReal + sep)) {
    throw new Error("Path escapes project root");
  }
  return targetReal;
}

const PINNED_PROJECT_ORDER = [
  "diazo-multica",
  "multica",
  "stip",
  "sbx-burner",
  "bryann2k-infra",
  "amontos-core",
  "obsidian-vault",
];

async function discoverMulticaWorktrees(): Promise<
  Array<{ name: string; path: string; taskLabel: string; mtimeMs: number }>
> {
  const found: Array<{ name: string; path: string; taskLabel: string; mtimeMs: number }> = [];
  const home = homedir();
  let homeEntries: string[] = [];
  try {
    homeEntries = await readdir(home);
  } catch {
    return found;
  }

  const wsRoots = homeEntries.filter((n) => n.startsWith("multica_workspaces"));
  for (const wsRootName of wsRoots) {
    const wsRoot = join(home, wsRootName);
    let slugDirs: string[] = [];
    try {
      slugDirs = (await readdir(wsRoot)).filter((n) => !n.startsWith("."));
    } catch {
      continue;
    }
    for (const slugDir of slugDirs) {
      const slugPath = join(wsRoot, slugDir);
      let taskDirs: string[] = [];
      try {
        taskDirs = (await readdir(slugPath)).filter((n) => !n.startsWith("."));
      } catch {
        continue;
      }
      for (const taskDir of taskDirs) {
        const workdir = join(slugPath, taskDir, "workdir");
        let workdirStat;
        try {
          workdirStat = await stat(workdir);
        } catch {
          continue;
        }
        if (!workdirStat.isDirectory()) continue;

        const issueMatch = taskDir.match(/^([a-z]+-\d+)/i);
        const taskLabel = issueMatch ? issueMatch[1]!.toUpperCase() : taskDir.slice(0, 14);

        const selfGit = await probeGitRepo(workdir);
        if (selfGit.isGitRepo && !selfGit.isBare) {
          found.push({
            name: `Worktree · ${taskLabel}`,
            path: workdir,
            taskLabel,
            mtimeMs: workdirStat.mtimeMs,
          });
          continue;
        }

        let children: string[] = [];
        try {
          children = (await readdir(workdir)).filter((n) => !n.startsWith("."));
        } catch {
          continue;
        }
        for (const child of children) {
          const childPath = join(workdir, child);
          const childGit = await probeGitRepo(childPath);
          if (childGit.isGitRepo && !childGit.isBare) {
            found.push({
              name: `Worktree · ${taskLabel} (${child})`,
              path: childPath,
              taskLabel,
              mtimeMs: workdirStat.mtimeMs,
            });
          }
        }
      }
    }
  }

  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return found.slice(0, 20);
}

async function discoverMulticaBareCaches(): Promise<Array<{ name: string; path: string }>> {
  const found: Array<{ name: string; path: string }> = [];
  const home = homedir();
  let homeEntries: string[] = [];
  try {
    homeEntries = await readdir(home);
  } catch {
    return found;
  }

  for (const wsRootName of homeEntries.filter((n) => n.startsWith("multica_workspaces"))) {
    const reposRoot = join(home, wsRootName, ".repos");
    let wsDirs: string[] = [];
    try {
      wsDirs = (await readdir(reposRoot)).filter((n) => !n.startsWith("."));
    } catch {
      continue;
    }
    for (const wsDir of wsDirs) {
      const dirPath = join(reposRoot, wsDir);
      let gitDirs: string[] = [];
      try {
        gitDirs = (await readdir(dirPath)).filter((n) => n.endsWith(".git"));
      } catch {
        continue;
      }
      for (const gitDir of gitDirs) {
        const full = join(dirPath, gitDir);
        const cleanName = gitDir.replace(/-[0-9a-f]{12}\.git$/i, "").replace(/\.git$/i, "");
        found.push({ name: `${cleanName} (Git cache)`, path: full });
      }
    }
  }
  return found;
}

async function listAllSources(): Promise<ForkProjectEntry[]> {
  const customDirs = await loadSavedDirs();
  const seen = new Set<string>();
  const entries: ForkProjectEntry[] = [];

  const addCandidate = async (
    dirPath: string,
    source: ForkProjectEntry["source"],
    overrideName?: string,
    worktreeTask?: string,
  ) => {
    try {
      const real = await realpath(dirPath);
      if (seen.has(real)) return;
      const st = await stat(real);
      if (!st.isDirectory()) return;
      seen.add(real);
      const gitInfo = await probeGitRepo(real);
      entries.push({
        name: overrideName || basename(real),
        path: real,
        isGitRepo: gitInfo.isGitRepo,
        isBare: gitInfo.isBare,
        branch: gitInfo.branch,
        remoteKey: gitInfo.remoteKey,
        source: gitInfo.isBare ? "bare" : source,
        worktreeTask,
      });
    } catch {
      // Skip inaccessible/missing directory
    }
  };

  for (const dir of customDirs) {
    await addCandidate(dir, "custom");
  }

  const worktrees = await discoverMulticaWorktrees();
  for (const wt of worktrees) {
    await addCandidate(wt.path, "worktree", wt.name, wt.taskLabel);
  }

  await addCandidate(join(homedir(), "Documents", "obsidian-vault"), "projects");

  const projectsRoot = join(homedir(), "Documents", "Projects");
  try {
    const names = await readdir(projectsRoot);
    await Promise.all(
      names
        .filter((n) => !n.startsWith(".") && n !== "doop") // never touch Orca's doop checkout
        .map((n) => addCandidate(join(projectsRoot, n), "projects")),
    );
  } catch {
    // Projects dir optional
  }

  const bareCaches = await discoverMulticaBareCaches();
  for (const b of bareCaches) {
    await addCandidate(b.path, "bare", b.name);
  }

  entries.sort((a, b) => {
    const rank = (s: ForkProjectEntry["source"]) =>
      s === "custom" ? 0 : s === "projects" ? 1 : s === "worktree" ? 2 : 3;
    if (a.source !== b.source) return rank(a.source) - rank(b.source);
    if (a.source === "worktree") return 0;
    const ia = PINNED_PROJECT_ORDER.indexOf(a.name);
    const ib = PINNED_PROJECT_ORDER.indexOf(b.name);
    if (ia !== -1 || ib !== -1) {
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    }
    return a.name.localeCompare(b.name);
  });

  return entries;
}

/**
 * Resolve ONLY the local checkouts, active Multica worktrees, and bare git caches
 * that belong to the currently selected Multica project (matched by local_directory
 * path or normalized GitHub `owner/repo` origin).
 */
async function resolveProjectSources(req: ForkResolveProjectRequest): Promise<ForkProjectEntry[]> {
  const all = await listAllSources();
  const wantedKeys = new Set(
    (req.repoUrls ?? []).map((u) => normalizeRepoKey(u)).filter((k): k is string => Boolean(k)),
  );
  const wantedDirs = new Set<string>();
  for (const d of req.localDirs ?? []) {
    try {
      wantedDirs.add(await realpath(d));
    } catch {
      // ignore missing path
    }
  }

  const matched = all.filter((entry) => {
    if (wantedDirs.has(entry.path)) return true;
    if (entry.remoteKey && wantedKeys.has(entry.remoteKey)) return true;
    // Also match common repo aliases like diazo <-> doop if remoteKey matches bare cache name
    if (entry.isBare && wantedKeys.size > 0) {
      const repoNames = [...wantedKeys].map((k) => k.split("/")[1] || "");
      const bareBase = entry.name.replace(/\s*\(Git cache\)$/i, "").toLowerCase();
      if (repoNames.includes(bareBase)) return true;
    }
    return false;
  });

  // Priority: Local checkout first, then active Worktrees of this project, then Bare Git cache
  const priority = (e: ForkProjectEntry) =>
    e.source === "projects" || e.source === "custom"
      ? 0
      : e.source === "worktree"
        ? 1
        : 2;
  matched.sort((a, b) => priority(a) - priority(b));
  return matched;
}

async function listDirectory(
  projectRoot: string,
  relPath = "",
  showHidden = false,
  ref?: string,
): Promise<ForkDirEntry[]> {
  const rootReal = await realpath(resolve(projectRoot));
  if (await isBareRepo(rootReal)) {
    const treeRef = sanitizeGitRef(ref, await resolveDefaultBrowseRef(rootReal));
    const cleanRel = relPath.replace(/^\/+|\/+$/g, "");
    const targetSpec = cleanRel ? `${treeRef}:${cleanRel}` : `${treeRef}^{tree}`;
    const out = await runGit(rootReal, ["ls-tree", "-l", targetSpec]);
    const results: ForkDirEntry[] = [];
    for (const line of out.split("\n")) {
      if (!line.trim()) continue;
      // Format: <mode> <type> <object> <size>\t<name>
      const tabIdx = line.indexOf("\t");
      if (tabIdx === -1) continue;
      const meta = line.slice(0, tabIdx).trim().split(/\s+/);
      const name = line.slice(tabIdx + 1).trim();
      const type = meta[1];
      const size = meta[3] && meta[3] !== "-" ? Number(meta[3]) || 0 : 0;
      if (!name) continue;
      if (!showHidden && name.startsWith(".") && name !== ".github" && name !== ".env.example") {
        continue;
      }
      if (type === "tree" && IGNORED_DIRS.has(name)) continue;
      const relativePath = cleanRel ? `${cleanRel}/${name}` : name;
      results.push({
        name,
        relativePath,
        kind: type === "tree" ? "dir" : "file",
        size,
      });
    }
    results.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return results;
  }

  const dirReal = await assertContainedPath(rootReal, relPath);
  const dirents = await readdir(dirReal, { withFileTypes: true });
  const results: ForkDirEntry[] = [];

  for (const entry of dirents) {
    if (
      !showHidden &&
      entry.name.startsWith(".") &&
      entry.name !== ".github" &&
      entry.name !== ".env.example"
    ) {
      continue;
    }
    if (entry.isDirectory() && IGNORED_DIRS.has(entry.name)) {
      continue;
    }
    const full = join(dirReal, entry.name);
    const rel = relative(rootReal, full).split(sep).join("/");
    if (entry.isDirectory()) {
      results.push({ name: entry.name, relativePath: rel, kind: "dir", size: 0 });
    } else if (entry.isFile()) {
      let size = 0;
      try {
        size = (await stat(full)).size;
      } catch {
        // ignore
      }
      results.push({ name: entry.name, relativePath: rel, kind: "file", size });
    }
  }

  results.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return results;
}

async function searchFiles(projectRoot: string, query: string, ref?: string): Promise<string[]> {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const rootReal = await realpath(resolve(projectRoot));

  if (await isBareRepo(rootReal)) {
    const treeRef = sanitizeGitRef(ref, await resolveDefaultBrowseRef(rootReal));
    const out = await runGit(rootReal, ["ls-tree", "-r", "--name-only", treeRef]);
    const matches: string[] = [];
    for (const line of out.split("\n")) {
      const rel = line.trim();
      if (!rel) continue;
      if (rel.toLowerCase().includes(needle)) {
        matches.push(rel);
        if (matches.length >= 120) break;
      }
    }
    return matches;
  }

  const matches: string[] = [];
  let visited = 0;
  const MAX_VISITED = 6000;
  const MAX_MATCHES = 120;

  async function walk(dir: string): Promise<void> {
    if (visited >= MAX_VISITED || matches.length >= MAX_MATCHES) return;
    let dirents;
    try {
      dirents = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of dirents) {
      if (visited >= MAX_VISITED || matches.length >= MAX_MATCHES) return;
      visited += 1;
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name) || (entry.name.startsWith(".") && entry.name !== ".github")) {
          continue;
        }
        await walk(join(dir, entry.name));
      } else if (entry.isFile()) {
        const rel = relative(rootReal, join(dir, entry.name)).split(sep).join("/");
        if (rel.toLowerCase().includes(needle)) {
          matches.push(rel);
        }
      }
    }
  }

  await walk(rootReal);
  return matches;
}

async function readProjectFile(
  projectRoot: string,
  relPath: string,
  ref?: string,
): Promise<ForkFileReadResult> {
  try {
    const rootReal = await realpath(resolve(projectRoot));
    if (await isBareRepo(rootReal)) {
      const treeRef = sanitizeGitRef(ref, await resolveDefaultBrowseRef(rootReal));
      const cleanRel = relPath.replace(/^\/+/, "");
      if (cleanRel.includes("..")) throw new Error("Invalid relative path");
      const raw = await runGitBuffer(rootReal, ["show", `${treeRef}:${cleanRel}`]);
      const slice = raw.subarray(0, MAX_READ_BYTES);
      const truncated = raw.length > MAX_READ_BYTES;
      const probe = slice.subarray(0, 8192);
      if (probe.includes(0)) {
        return {
          ok: true,
          relativePath: cleanRel,
          fullPath: "",
          binary: true,
          truncated: false,
          size: raw.length,
          lineCount: 0,
          content: "",
        };
      }
      const content = slice.toString("utf-8");
      const lineCount = content.length === 0 ? 0 : content.split("\n").length;
      return {
        ok: true,
        relativePath: cleanRel,
        fullPath: "",
        binary: false,
        truncated,
        size: raw.length,
        lineCount,
        content,
      };
    }

    const fullPath = await assertContainedPath(rootReal, relPath);
    const st = await stat(fullPath);
    if (!st.isFile()) {
      return {
        ok: false,
        error: "Not a regular file",
        relativePath: relPath,
        fullPath,
        size: 0,
        lineCount: 0,
        content: "",
      };
    }
    const raw = await readFile(fullPath);
    const slice = raw.subarray(0, MAX_READ_BYTES);
    const truncated = raw.length > MAX_READ_BYTES;
    const probe = slice.subarray(0, 8192);
    if (probe.includes(0)) {
      return {
        ok: true,
        relativePath: relPath,
        fullPath,
        binary: true,
        truncated: false,
        size: st.size,
        lineCount: 0,
        content: "",
      };
    }
    const content = slice.toString("utf-8");
    const lineCount = content.length === 0 ? 0 : content.split("\n").length;
    return {
      ok: true,
      relativePath: relPath,
      fullPath,
      binary: false,
      truncated,
      size: st.size,
      lineCount,
      content,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      relativePath: relPath,
      fullPath: "",
      size: 0,
      lineCount: 0,
      content: "",
    };
  }
}

function splitUnifiedPatches(
  rawDiff: string,
): Map<string, { patch: string; binary: boolean; additions: number; deletions: number }> {
  const map = new Map<
    string,
    { patch: string; binary: boolean; additions: number; deletions: number }
  >();
  if (!rawDiff.trim()) return map;
  const sections = rawDiff.split(/^diff --git /m).slice(1);
  for (const section of sections) {
    const fullPatch = "diff --git " + section;
    const firstLineEnd = section.indexOf("\n");
    const header = firstLineEnd === -1 ? section : section.slice(0, firstLineEnd);
    const match = header.match(/^a\/(.+?) b\/(.+)$/);
    const filePath = match ? match[2] : "";
    if (!filePath) continue;
    const binary = /^Binary files /m.test(section) || /^GIT binary patch/m.test(section);
    let additions = 0;
    let deletions = 0;
    if (!binary) {
      for (const line of section.split("\n")) {
        if (line.startsWith("+") && !line.startsWith("+++")) additions += 1;
        else if (line.startsWith("-") && !line.startsWith("---")) deletions += 1;
      }
    }
    map.set(filePath, { patch: fullPatch, binary, additions, deletions });
  }
  return map;
}

async function resolveDefaultBaseRef(cwd: string, currentBranch: string): Promise<string> {
  const candidates = ["origin/dev", "dev", "origin/main", "main", "origin/master", "master"];
  for (const ref of candidates) {
    if (ref === currentBranch) continue;
    try {
      await runGit(cwd, ["rev-parse", "--verify", "--quiet", ref], 2000);
      return ref;
    } catch {
      // try next
    }
  }
  for (const ref of candidates) {
    try {
      await runGit(cwd, ["rev-parse", "--verify", "--quiet", ref], 2000);
      return ref;
    } catch {
      // try next
    }
  }
  return "HEAD~1";
}

async function listGitRefs(projectRoot: string): Promise<ForkGitRefsResult> {
  try {
    const cwd = await realpath(resolve(projectRoot));
    let currentBranch = "HEAD";
    try {
      currentBranch = (await runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
    } catch {
      currentBranch = await resolveDefaultBrowseRef(cwd);
    }
    const defaultBase = await resolveDefaultBaseRef(cwd, currentBranch);
    const localOut = await runGit(cwd, [
      "for-each-ref",
      "--sort=-committerdate",
      "--format=%(refname:short)",
      "refs/heads",
    ]);
    const remoteOut = await runGit(cwd, [
      "for-each-ref",
      "--sort=-committerdate",
      "--format=%(refname:short)",
      "refs/remotes/origin",
    ]);
    const logRef = await resolveDefaultBrowseRef(cwd);
    const logOut = await runGit(cwd, [
      "log",
      logRef,
      "-n",
      "25",
      "--format=%H%x09%h%x09%cr%x09%s",
    ]);
    const localBranches = localOut.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 40);
    const remoteBranches = remoteOut
      .split("\n")
      .map((s) => s.trim())
      .filter((s) => s && s !== "origin/HEAD" && s !== "origin")
      .slice(0, 60);
    const recentCommits: ForkGitCommitEntry[] = logOut
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [sha = "", shortSha = "", relativeDate = "", subject = ""] = line.split("\t");
        return { sha, shortSha, relativeDate, subject };
      })
      .filter((c) => Boolean(c.sha));

    return {
      ok: true,
      currentBranch,
      defaultBase,
      localBranches,
      remoteBranches,
      recentCommits,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      currentBranch: "",
      defaultBase: "",
      localBranches: [],
      remoteBranches: [],
      recentCommits: [],
    };
  }
}

async function buildUntrackedPatch(cwd: string, relPath: string): Promise<ForkGitDiffFile> {
  const read = await readProjectFile(cwd, relPath);
  if (!read.ok || read.binary) {
    return {
      path: relPath,
      status: "?",
      additions: 0,
      deletions: 0,
      binary: Boolean(read.binary),
      patch: "",
    };
  }
  const lines = read.content.split("\n");
  const patchLines = [
    `diff --git a/${relPath} b/${relPath}`,
    "new file mode 100644",
    "--- /dev/null",
    `+++ b/${relPath}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map((l) => `+${l}`),
  ];
  return {
    path: relPath,
    status: "?",
    additions: lines.length,
    deletions: 0,
    binary: false,
    patch: patchLines.join("\n"),
  };
}

function parseNameStatusAndDiff(nameStatus: string, diffOut: string): ForkGitDiffFile[] {
  const patchMap = splitUnifiedPatches(diffOut);
  const files: ForkGitDiffFile[] = [];
  for (const rawLine of nameStatus.split("\n")) {
    if (!rawLine.trim()) continue;
    const parts = rawLine.split("\t");
    const code = parts[0]?.[0] ?? "M";
    const filePath = code === "R" ? (parts[2] ?? parts[1] ?? "") : (parts[1] ?? "");
    const previousPath = code === "R" ? parts[1] : undefined;
    if (!filePath) continue;
    const status: ForkGitDiffFile["status"] =
      code === "A" ? "A" : code === "D" ? "D" : code === "R" ? "R" : "M";
    const parsed = patchMap.get(filePath);
    files.push({
      path: filePath,
      previousPath,
      status,
      additions: parsed?.additions ?? 0,
      deletions: parsed?.deletions ?? 0,
      binary: parsed?.binary ?? false,
      patch: parsed?.patch ?? "",
    });
  }
  return files;
}

async function getGitDiff(
  projectRoot: string,
  mode: ForkGitDiffMode = "working",
  explicitBaseRef?: string,
  explicitHeadRef?: string,
): Promise<ForkGitDiffResult> {
  try {
    const cwd = await realpath(resolve(projectRoot));
    const bare = await isBareRepo(cwd);
    const defaultRef = await resolveDefaultBrowseRef(cwd);
    let branch = defaultRef;
    try {
      branch = (await runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
    } catch {
      branch = defaultRef;
    }
    const headSha = (await runGit(cwd, ["rev-parse", "--short", defaultRef])).trim();

    if (mode === "working") {
      if (bare) {
        return { ok: true, mode, branch, baseRef: defaultRef, headRef: "working", headSha, files: [] };
      }
      const statusOut = await runGit(cwd, ["status", "--porcelain=v1", "-uall"]);
      const diffOut = await runGit(cwd, ["diff", "HEAD"]);
      const patchMap = splitUnifiedPatches(diffOut);
      const files: ForkGitDiffFile[] = [];
      const seen = new Set<string>();

      for (const rawLine of statusOut.split("\n")) {
        if (!rawLine.trim()) continue;
        const xy = rawLine.slice(0, 2);
        let filePath = rawLine.slice(3).trim();
        let previousPath: string | undefined;
        if (filePath.includes(" -> ")) {
          const parts = filePath.split(" -> ");
          previousPath = parts[0]?.replace(/^"|"$/g, "");
          filePath = (parts[1] ?? filePath).replace(/^"|"$/g, "");
        } else {
          filePath = filePath.replace(/^"|"$/g, "");
        }
        if (seen.has(filePath)) continue;
        seen.add(filePath);

        if (xy === "??") {
          files.push(await buildUntrackedPatch(cwd, filePath));
          continue;
        }
        const status: ForkGitDiffFile["status"] =
          xy.includes("D") ? "D" : xy.includes("A") ? "A" : xy.includes("R") ? "R" : "M";
        const parsed = patchMap.get(filePath);
        files.push({
          path: filePath,
          previousPath,
          status,
          additions: parsed?.additions ?? 0,
          deletions: parsed?.deletions ?? 0,
          binary: parsed?.binary ?? false,
          patch: parsed?.patch ?? "",
        });
      }

      return { ok: true, mode, branch, baseRef: "HEAD", headRef: "working", headSha, files };
    }

    if (mode === "commit") {
      const targetCommit = sanitizeGitRef(explicitHeadRef, defaultRef);
      const nameStatus = await runGit(cwd, [
        "diff-tree",
        "--no-commit-id",
        "--name-status",
        "-r",
        "-m",
        "--first-parent",
        targetCommit,
      ]);
      const diffOut = await runGit(cwd, [
        "show",
        "--format=",
        "--first-parent",
        "--patch",
        targetCommit,
      ]);
      const shortTarget = (await runGit(cwd, ["rev-parse", "--short", targetCommit])).trim();
      const files = parseNameStatusAndDiff(nameStatus, diffOut);
      return {
        ok: true,
        mode,
        branch,
        baseRef: `${shortTarget}~1`,
        headRef: shortTarget,
        headSha: shortTarget,
        files,
      };
    }

    // Branch mode: diff baseRef...headRef
    const headRef = sanitizeGitRef(explicitHeadRef, defaultRef);
    const defaultBase = await resolveDefaultBaseRef(cwd, headRef === "HEAD" ? branch : headRef);
    const baseRef = sanitizeGitRef(explicitBaseRef, defaultBase);
    const nameStatus = await runGit(cwd, ["diff", "--name-status", `${baseRef}...${headRef}`]);
    const diffOut = await runGit(cwd, ["diff", `${baseRef}...${headRef}`]);
    const files = parseNameStatusAndDiff(nameStatus, diffOut);
    return { ok: true, mode, branch, baseRef, headRef, headSha, files };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      mode,
      branch: "",
      baseRef: "",
      headRef: "",
      headSha: "",
      files: [],
    };
  }
}

async function fetchRepo(projectRoot: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const cwd = await realpath(resolve(projectRoot));
    await runGit(cwd, ["fetch", "--all", "--prune"], 25_000);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function listBurnerPreviews(): Promise<ForkBurnerPreview[]> {
  try {
    const { stdout } = await execFileAsync("/opt/homebrew/bin/sbx", ["--no-input", "ls"], {
      timeout: 3000,
    });
    const previews: ForkBurnerPreview[] = [];
    for (const line of stdout.split("\n")) {
      const portMatch = line.match(/127\.0\.0\.1:(\d+)/);
      if (!portMatch) continue;
      const port = Number(portMatch[1]);
      const cols = line.trim().split(/\s+/);
      const name = cols[0] ?? `sandbox-${port}`;
      const status = line.includes("running") ? "running" : "active";
      previews.push({
        name,
        url: `http://127.0.0.1:${port}`,
        port,
        status,
      });
    }
    return previews;
  } catch {
    return [];
  }
}

export function setupForkWorkbench(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle(FORK_WORKBENCH_LIST_PROJECTS, () => listAllSources());

  ipcMain.handle(FORK_WORKBENCH_RESOLVE_PROJECT, (_event, req: ForkResolveProjectRequest) =>
    resolveProjectSources(req),
  );

  ipcMain.handle(FORK_WORKBENCH_FETCH_REPO, (_event, projectRoot: string) =>
    fetchRepo(projectRoot),
  );

  ipcMain.handle(FORK_WORKBENCH_ADD_PROJECT, async () => {
    const win = getWindow();
    const res = win
      ? await dialog.showOpenDialog(win, { properties: ["openDirectory"] })
      : await dialog.showOpenDialog({ properties: ["openDirectory"] });
    if (res.canceled || !res.filePaths[0]) return { ok: false, cancelled: true };
    const chosen = await realpath(res.filePaths[0]);
    const existing = await loadSavedDirs();
    if (!existing.includes(chosen)) {
      await saveCustomDirs([...existing, chosen]);
    }
    return { ok: true, path: chosen };
  });

  ipcMain.handle(
    FORK_WORKBENCH_LIST_DIR,
    (_event, req: { projectRoot: string; relPath?: string; showHidden?: boolean; ref?: string }) =>
      listDirectory(req.projectRoot, req.relPath ?? "", Boolean(req.showHidden), req.ref),
  );

  ipcMain.handle(
    FORK_WORKBENCH_SEARCH_FILES,
    (_event, req: { projectRoot: string; query: string; ref?: string }) =>
      searchFiles(req.projectRoot, req.query, req.ref),
  );

  ipcMain.handle(
    FORK_WORKBENCH_READ_FILE,
    (_event, req: { projectRoot: string; relPath: string; ref?: string }) =>
      readProjectFile(req.projectRoot, req.relPath, req.ref),
  );

  ipcMain.handle(FORK_WORKBENCH_LIST_REFS, (_event, projectRoot: string) =>
    listGitRefs(projectRoot),
  );

  ipcMain.handle(
    FORK_WORKBENCH_GIT_DIFF,
    (
      _event,
      req: {
        projectRoot: string;
        mode?: ForkGitDiffMode;
        baseRef?: string;
        headRef?: string;
      },
    ) => getGitDiff(req.projectRoot, req.mode ?? "working", req.baseRef, req.headRef),
  );

  ipcMain.handle(FORK_WORKBENCH_BURNER_PREVIEWS, () => listBurnerPreviews());
}
