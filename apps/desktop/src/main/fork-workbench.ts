// Fork-only Electron main handlers for the Orca-style Project Files,
// Worktree + Local Git Diffs, Git Refs, and live Burner sandbox preview discovery.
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
  FORK_WORKBENCH_GIT_DIFF,
  FORK_WORKBENCH_LIST_DIR,
  FORK_WORKBENCH_LIST_PROJECTS,
  FORK_WORKBENCH_LIST_REFS,
  FORK_WORKBENCH_READ_FILE,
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
} from "../shared/fork-workbench";

const execFileAsync = promisify(execFile);

const CONFIG_PATH = join(homedir(), ".multica", "fork-workbench.json");
const MAX_READ_BYTES = 512 * 1024;
const MAX_GIT_BUFFER = 16 * 1024 * 1024;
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

async function probeGitBranch(dir: string): Promise<{ isGitRepo: boolean; branch: string | null }> {
  try {
    const out = await runGit(dir, ["rev-parse", "--abbrev-ref", "HEAD"], 2500);
    return { isGitRepo: true, branch: out.trim() || null };
  } catch {
    return { isGitRepo: false, branch: null };
  }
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

        // Check if workdir itself is a git repo or contains child repo folders
        const selfGit = await probeGitBranch(workdir);
        if (selfGit.isGitRepo) {
          found.push({
            name: `${taskLabel} · ${taskDir.slice(0, 16)}`,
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
          const childGit = await probeGitBranch(childPath);
          if (childGit.isGitRepo) {
            found.push({
              name: `${taskLabel} · ${child}`,
              path: childPath,
              taskLabel,
              mtimeMs: workdirStat.mtimeMs,
            });
          }
        }
      }
    }
  }

  // Newest worktrees first, cap to 15 most recent so dropdown stays crisp
  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return found.slice(0, 15);
}

async function listProjects(): Promise<ForkProjectEntry[]> {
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
      const gitInfo = await probeGitBranch(real);
      entries.push({
        name: overrideName || basename(real),
        path: real,
        isGitRepo: gitInfo.isGitRepo,
        branch: gitInfo.branch,
        source,
        worktreeTask,
      });
    } catch {
      // Skip inaccessible/missing directory
    }
  };

  for (const dir of customDirs) {
    await addCandidate(dir, "custom");
  }

  // Include active Multica agent worktrees!
  const worktrees = await discoverMulticaWorktrees();
  for (const wt of worktrees) {
    await addCandidate(wt.path, "worktree", wt.name, wt.taskLabel);
  }

  // Always include Obsidian vault if present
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

  entries.sort((a, b) => {
    const rank = (s: ForkProjectEntry["source"]) =>
      s === "custom" ? 0 : s === "worktree" ? 1 : 2;
    if (a.source !== b.source) return rank(a.source) - rank(b.source);
    if (a.source === "worktree") return 0; // preserve recency order
    const ia = PINNED_PROJECT_ORDER.indexOf(a.name);
    const ib = PINNED_PROJECT_ORDER.indexOf(b.name);
    if (ia !== -1 || ib !== -1) {
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    }
    if (a.isGitRepo !== b.isGitRepo) return a.isGitRepo ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return entries;
}

async function listDirectory(
  projectRoot: string,
  relPath = "",
  showHidden = false,
): Promise<ForkDirEntry[]> {
  const rootReal = await realpath(resolve(projectRoot));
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

async function searchFiles(projectRoot: string, query: string): Promise<string[]> {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const rootReal = await realpath(resolve(projectRoot));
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

async function readProjectFile(projectRoot: string, relPath: string): Promise<ForkFileReadResult> {
  try {
    const fullPath = await assertContainedPath(projectRoot, relPath);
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
  return "HEAD~1";
}

async function listGitRefs(projectRoot: string): Promise<ForkGitRefsResult> {
  try {
    const cwd = await realpath(resolve(projectRoot));
    const currentBranch = (await runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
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
    const logOut = await runGit(cwd, [
      "log",
      "-n",
      "25",
      "--format=%H%x09%h%x09%cr%x09%s",
    ]);
    const localBranches = localOut.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 40);
    const remoteBranches = remoteOut
      .split("\n")
      .map((s) => s.trim())
      .filter((s) => s && s !== "origin/HEAD" && s !== "origin")
      .slice(0, 50);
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

const SAFE_REF_RE = /^[A-Za-z0-9._/~^@-]+$/;

function sanitizeGitRef(ref: string | undefined, fallback: string): string {
  const clean = (ref ?? "").trim();
  if (!clean) return fallback;
  if (!SAFE_REF_RE.test(clean) || clean.startsWith("-")) {
    throw new Error(`Invalid git ref: ${clean}`);
  }
  return clean;
}

async function getGitDiff(
  projectRoot: string,
  mode: ForkGitDiffMode = "working",
  explicitBaseRef?: string,
  explicitHeadRef?: string,
): Promise<ForkGitDiffResult> {
  try {
    const cwd = await realpath(resolve(projectRoot));
    const branch = (await runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
    const headSha = (await runGit(cwd, ["rev-parse", "--short", "HEAD"])).trim();

    if (mode === "working") {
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
      const targetCommit = sanitizeGitRef(explicitHeadRef, "HEAD");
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
    const headRef = sanitizeGitRef(explicitHeadRef, "HEAD");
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
  ipcMain.handle(FORK_WORKBENCH_LIST_PROJECTS, () => listProjects());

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
    (_event, req: { projectRoot: string; relPath?: string; showHidden?: boolean }) =>
      listDirectory(req.projectRoot, req.relPath ?? "", Boolean(req.showHidden)),
  );

  ipcMain.handle(
    FORK_WORKBENCH_SEARCH_FILES,
    (_event, req: { projectRoot: string; query: string }) =>
      searchFiles(req.projectRoot, req.query),
  );

  ipcMain.handle(
    FORK_WORKBENCH_READ_FILE,
    (_event, req: { projectRoot: string; relPath: string }) =>
      readProjectFile(req.projectRoot, req.relPath),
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
