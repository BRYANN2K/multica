// Read-only git access for the fork's review and file views. No Electron
// import, so the whole module runs under test against a real repository.
//
// Paths always travel NUL-delimited (`-z`): names with spaces, quotes or
// accents come through untouched. Every call uses execFile, never a shell.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readFile, readlink, realpath } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import {
  FORK_WORKTREE_HEAD,
  type ForkChangedFile,
  type ForkChangesResult,
  type ForkChangeStatus,
  type ForkFileDiffRequest,
  type ForkFileDiffResult,
  type ForkGitCommitEntry,
  type ForkGitRefsResult,
  type ForkGrepMatch,
  type ForkGrepResult,
  type ForkReviewScope,
  type ForkStatusMap,
} from "../../shared/fork-workbench";

const MAX_GIT_BUFFER = 64 * 1024 * 1024;
/** Above this a file's diff is not drawn. */
export const MAX_DIFF_BYTES = 3 * 1024 * 1024;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_UNTRACKED_COUNTED = 400;
/** Context wide enough to carry any file we agree to draw. */
const FULL_CONTEXT = "-U1000000";
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const SAFE_REF_RE = /^[A-Za-z0-9._/~^@{}+=#-]+$/;

const IMAGE_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
};

export interface GitOptions {
  timeoutMs?: number;
  /** Exit codes that are an answer rather than a failure (`grep` exits 1 on no match). */
  okCodes?: number[];
  input?: string;
  env?: Record<string, string>;
}

export function runGitBuffer(cwd: string, args: string[], options: GitOptions = {}): Promise<Buffer> {
  return new Promise((resolvePromise, reject) => {
    const child = execFile(
      "git",
      ["--no-pager", "--literal-pathspecs", "-c", "core.quotepath=off", ...args],
      {
        cwd,
        timeout: options.timeoutMs ?? 20_000,
        maxBuffer: MAX_GIT_BUFFER,
        encoding: "buffer",
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: "0",
          // Reading status must never take the index lock from a working agent.
          GIT_OPTIONAL_LOCKS: "0",
          LC_ALL: "C",
          ...options.env,
        },
      },
      (error, stdout, stderr) => {
        if (!error) return resolvePromise(stdout);
        const code = (error as { code?: unknown }).code;
        if (typeof code === "number" && options.okCodes?.includes(code)) return resolvePromise(stdout);
        const message = stderr.toString("utf-8").trim().split("\n")[0];
        reject(new Error(message || error.message));
      },
    );
    if (options.input !== undefined) child.stdin?.end(options.input);
  });
}

export async function runGit(cwd: string, args: string[], options?: GitOptions): Promise<string> {
  return (await runGitBuffer(cwd, args, options)).toString("utf-8");
}

export async function gitLine(cwd: string, args: string[]): Promise<string | null> {
  try {
    return (await runGit(cwd, args, { timeoutMs: 4000 })).trim() || null;
  } catch {
    return null;
  }
}

export function safeRef(ref: string): string {
  const clean = ref.trim();
  if (!clean || clean.startsWith("-") || !SAFE_REF_RE.test(clean)) {
    throw new Error(`Invalid git ref: ${clean || "(empty)"}`);
  }
  return clean;
}

export async function isBareRepo(cwd: string): Promise<boolean> {
  return (await gitLine(cwd, ["rev-parse", "--is-bare-repository"])) === "true";
}

/** Resolve `relPath` inside `root`, refusing `..` and symlinks that leave it. */
export async function containedPath(root: string, relPath: string): Promise<string> {
  const rootReal = await realpath(resolve(root));
  const target = await realpath(resolve(rootReal, relPath || "."));
  if (target !== rootReal && !target.startsWith(rootReal + sep)) {
    throw new Error("Path escapes the project folder");
  }
  return target;
}

export function isBinary(content: Buffer): boolean {
  return content.subarray(0, 8000).includes(0);
}

export function imageDataUrl(path: string, content: Buffer): string | null {
  const type = IMAGE_TYPES[extname(path).toLowerCase()];
  if (!type || content.length > MAX_IMAGE_BYTES) return null;
  return `data:${type};base64,${content.toString("base64")}`;
}

const isImage = (path: string) => extname(path).toLowerCase() in IMAGE_TYPES;
const isSvg = (path: string) => extname(path).toLowerCase() === ".svg";

// ---------------------------------------------------------------------------
// Refs

async function firstExistingRef(cwd: string, refs: string[]): Promise<string | null> {
  for (const ref of refs) {
    if (await gitLine(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`])) return ref;
  }
  return null;
}

/** The ref a bare cache is browsed at when none is picked. */
export async function defaultBrowseRef(cwd: string): Promise<string> {
  return (
    (await firstExistingRef(cwd, [
      "HEAD",
      "dev",
      "main",
      "master",
      "origin/dev",
      "origin/main",
      "origin/master",
    ])) ?? "HEAD"
  );
}

/**
 * The branch a review compares against. A shared `dev` wins over the remote's
 * default branch because that is where feature branches merge first.
 */
export async function defaultBaseRef(cwd: string, currentBranch: string): Promise<string> {
  const remoteHead = await gitLine(cwd, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  const candidates = [
    "origin/dev",
    "dev",
    ...(remoteHead ? [remoteHead] : []),
    "origin/main",
    "main",
    "origin/master",
    "master",
  ].filter((ref) => ref !== currentBranch);
  return (await firstExistingRef(cwd, candidates)) ?? "HEAD";
}

async function listBranches(cwd: string, namespace: string, limit: number): Promise<string[]> {
  const out = await runGit(cwd, [
    "for-each-ref",
    "--sort=-committerdate",
    `--count=${limit}`,
    "--format=%(refname:short)%00%(symref)",
    namespace,
  ]);
  return out
    .split("\n")
    .map((line) => line.split("\0"))
    .filter(([name, symref]) => name && !symref)
    .map(([name]) => name!);
}

export async function listGitRefs(projectRoot: string): Promise<ForkGitRefsResult> {
  try {
    const cwd = await realpath(resolve(projectRoot));
    const isBare = await isBareRepo(cwd);
    const currentBranch = (await gitLine(cwd, ["symbolic-ref", "--quiet", "--short", "HEAD"])) ?? "";
    const [defaultBase, localBranches, remoteBranches, logRef] = await Promise.all([
      defaultBaseRef(cwd, currentBranch),
      listBranches(cwd, "refs/heads", 200),
      listBranches(cwd, "refs/remotes", 300),
      defaultBrowseRef(cwd),
    ]);
    // A repository without a single commit has no log yet.
    const log = await runGit(cwd, [
      "log",
      logRef,
      "-n",
      "100",
      "--format=%H%x00%h%x00%an%x00%cr%x00%s",
      "--",
    ]).catch(() => "");
    const recentCommits: ForkGitCommitEntry[] = log
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [sha = "", shortSha = "", author = "", relativeDate = "", subject = ""] = line.split("\0");
        return { sha, shortSha, author, relativeDate, subject };
      });
    return { ok: true, isBare, currentBranch, defaultBase, localBranches, remoteBranches, recentCommits };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      isBare: false,
      currentBranch: "",
      defaultBase: "",
      localBranches: [],
      remoteBranches: [],
      recentCommits: [],
    };
  }
}

// ---------------------------------------------------------------------------
// Changes

interface ResolvedScope {
  /** Arguments that make `git diff` compare the scope's two ends. */
  args: string[];
  baseSha: string;
  headSha: string;
  /** The after side is the checkout on disk. */
  worktree: boolean;
  untracked: boolean;
  /** Commit or tree holding the before side; null means the index. */
  beforeTree: string | null;
  /** Commit holding the after side; null means the index, unless `worktree`. */
  afterTree: string | null;
}

async function resolveScope(cwd: string, scope: ForkReviewScope): Promise<ResolvedScope> {
  if (scope.kind === "commit") {
    const sha = await runGit(cwd, ["rev-parse", "--verify", `${safeRef(scope.sha)}^{commit}`]);
    const head = sha.trim();
    // Diff a merge against its first parent, and a root commit against nothing.
    const base = (await gitLine(cwd, ["rev-parse", "--verify", "--quiet", `${head}^1`])) ?? EMPTY_TREE;
    return {
      args: [base, head],
      baseSha: base,
      headSha: head,
      worktree: false,
      untracked: false,
      beforeTree: base,
      afterTree: head,
    };
  }

  if (scope.kind === "range") {
    const [base, head] = await Promise.all(
      [scope.base, scope.head].map(async (ref) => (await runGit(cwd, ["rev-parse", "--verify", `${safeRef(ref)}^{commit}`])).trim()),
    );
    return {
      args: [base!, head!],
      baseSha: base!,
      headSha: head!,
      worktree: false,
      untracked: false,
      beforeTree: base!,
      afterTree: head!,
    };
  }

  const bare = await isBareRepo(cwd);
  if (scope.kind === "branch") {
    const worktree = scope.head === FORK_WORKTREE_HEAD;
    if (worktree && bare) throw new Error("A git cache has no working tree");
    const headRef = worktree ? "HEAD" : safeRef(scope.head);
    const baseRef = safeRef(scope.base);
    const head = (await runGit(cwd, ["rev-parse", "--verify", `${headRef}^{commit}`])).trim();
    const baseCommit = (await runGit(cwd, ["rev-parse", "--verify", `${baseRef}^{commit}`])).trim();
    // Compare from the fork point, so commits that landed on the base since
    // do not show up reversed. Unrelated histories have no fork point.
    const base = (await gitLine(cwd, ["merge-base", baseCommit, head])) ?? baseCommit;
    return {
      args: worktree ? [base] : [base, head],
      baseSha: base,
      headSha: worktree ? "" : head,
      worktree,
      untracked: worktree,
      beforeTree: base,
      afterTree: worktree ? null : head,
    };
  }

  if (bare) throw new Error("A git cache has no working tree");
  const head = (await gitLine(cwd, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"])) ?? EMPTY_TREE;
  if (scope.area === "staged") {
    return {
      args: ["--cached", head],
      baseSha: head,
      headSha: "",
      worktree: false,
      untracked: false,
      beforeTree: head,
      afterTree: null,
    };
  }
  const unstaged = scope.area === "unstaged";
  return {
    args: unstaged ? [] : [head],
    baseSha: head,
    headSha: "",
    worktree: true,
    untracked: true,
    beforeTree: unstaged ? null : head,
    afterTree: null,
  };
}

/** Parse `git diff --raw --numstat -z`: every raw record, then every count. */
export function parseRawNumstat(out: string): ForkChangedFile[] {
  const fields = out.split("\0");
  const files = new Map<string, ForkChangedFile>();
  let i = 0;
  while (i < fields.length) {
    const field = fields[i]!;
    if (field.startsWith(":")) {
      const [oldMode = "", newMode = "", oldOid = "", newOid = "", code = "M"] = field.slice(1).split(" ");
      const letter = code[0]!;
      const moved = letter === "R" || letter === "C";
      const first = fields[i + 1] ?? "";
      const path = moved ? (fields[i + 2] ?? "") : first;
      i += moved ? 3 : 2;
      if (!path) continue;
      const status: ForkChangeStatus =
        letter === "C"
          ? "A"
          : letter === "A" || letter === "D" || letter === "R" || letter === "U"
            ? letter
            : "M";
      // A conflicted path is listed twice; the conflict is what matters.
      if (files.get(path)?.status === "U") continue;
      files.set(path, {
        path,
        ...(letter === "R" ? { previousPath: first } : {}),
        status,
        additions: 0,
        deletions: 0,
        binary: false,
        ...(oldMode === "160000" || newMode === "160000" ? { submodule: true } : {}),
        signature: `${oldMode}:${oldOid}:${newMode}:${newOid}`,
      });
      continue;
    }
    const counts = /^(-|\d+)\t(-|\d+)\t([\s\S]*)$/.exec(field);
    if (!counts) {
      i += 1;
      continue;
    }
    // A rename leaves the path empty and puts both names in the next fields.
    const path = counts[3] || fields[i + 2] || "";
    i += counts[3] ? 1 : 3;
    const file = files.get(path);
    if (!file) continue;
    file.binary = counts[1] === "-";
    file.additions = file.binary ? 0 : Number(counts[1]);
    file.deletions = file.binary ? 0 : Number(counts[2]);
  }
  return [...files.values()];
}

function countLines(content: string): number {
  if (!content) return 0;
  return content.split("\n").length - (content.endsWith("\n") ? 1 : 0);
}

/** Read a working-tree file as git would: a symlink is its target's name. */
async function readWorktreeFile(cwd: string, path: string): Promise<Buffer> {
  const full = resolve(cwd, path);
  if (!full.startsWith(cwd + sep)) throw new Error("Path escapes the project folder");
  if ((await lstat(full)).isSymbolicLink()) return Buffer.from(await readlink(full));
  return readFile(await containedPath(cwd, path));
}

async function worktreeStamp(cwd: string, path: string): Promise<string> {
  try {
    const st = await lstat(resolve(cwd, path));
    return `${st.size}:${st.mtimeMs}`;
  } catch {
    return "gone";
  }
}

async function untrackedFiles(cwd: string): Promise<ForkChangedFile[]> {
  const out = await runGit(cwd, ["ls-files", "--others", "--exclude-standard", "-z"]);
  const paths = out.split("\0").filter((path) => path && !path.endsWith("/"));
  return Promise.all(
    paths.map(async (path, index): Promise<ForkChangedFile> => {
      const file: ForkChangedFile = {
        path,
        status: "?",
        additions: 0,
        deletions: 0,
        binary: isImage(path),
        signature: `?:${await worktreeStamp(cwd, path)}`,
      };
      if (file.binary || index >= MAX_UNTRACKED_COUNTED) return file;
      try {
        if ((await lstat(resolve(cwd, path))).size > MAX_DIFF_BYTES) return file;
        const content = await readWorktreeFile(cwd, path);
        file.binary = isBinary(content);
        if (!file.binary) file.additions = countLines(content.toString("utf-8"));
      } catch {
        // It vanished between the listing and the read.
      }
      return file;
    }),
  );
}

export const DIFF_FLAGS = ["--no-ext-diff", "--no-textconv", "--no-color", "-M"];

export async function listChanges(
  projectRoot: string,
  scope: ForkReviewScope,
  ignoreWhitespace = false,
): Promise<ForkChangesResult> {
  try {
    const cwd = await realpath(resolve(projectRoot));
    const resolved = await resolveScope(cwd, scope);
    const out = await runGit(cwd, [
      "diff",
      ...DIFF_FLAGS,
      "--raw",
      "--numstat",
      "--no-abbrev",
      "-z",
      ...(ignoreWhitespace ? ["-w"] : []),
      ...resolved.args,
      "--",
    ]);
    let files = parseRawNumstat(out);
    if (ignoreWhitespace) {
      // `--raw` still lists a file whose only change was whitespace.
      files = files.filter(
        (file) => file.status !== "M" || file.binary || file.submodule || file.additions + file.deletions > 0,
      );
    }
    if (resolved.worktree) {
      // Git reports a null id for content it has not hashed; the file's own
      // stamp stands in, so an edit always changes the signature.
      await Promise.all(
        files.map(async (file) => {
          file.signature += `:${await worktreeStamp(cwd, file.path)}`;
        }),
      );
    }
    if (resolved.untracked) files = files.concat(await untrackedFiles(cwd));
    for (const file of files) {
      file.signature = createHash("sha1").update(file.signature).digest("hex").slice(0, 16);
    }
    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    return {
      ok: true,
      baseSha: resolved.baseSha === EMPTY_TREE ? "" : resolved.baseSha.slice(0, 9),
      headSha: resolved.headSha.slice(0, 9),
      files,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      baseSha: "",
      headSha: "",
      files: [],
    };
  }
}

/** Content of one side, or null when the file does not exist there. */
async function readSide(
  cwd: string,
  path: string,
  tree: string | null,
  worktree: boolean,
): Promise<Buffer | null> {
  try {
    if (worktree) return await readWorktreeFile(cwd, path);
    return await runGitBuffer(cwd, ["cat-file", "blob", `${tree ?? ""}:${path}`]);
  } catch {
    return null;
  }
}

export async function readFileDiff(request: ForkFileDiffRequest): Promise<ForkFileDiffResult> {
  try {
    const cwd = await realpath(resolve(request.projectRoot));
    const { path, previousPath, status } = request.file;
    const resolved = await resolveScope(cwd, request.scope);

    const images = async () => {
      const [before, after] = await Promise.all([
        status === "A" || status === "?"
          ? null
          : readSide(cwd, previousPath ?? path, resolved.beforeTree, false),
        status === "D" ? null : readSide(cwd, path, resolved.afterTree, resolved.worktree),
      ]);
      const beforeUrl = before && imageDataUrl(path, before);
      const afterUrl = after && imageDataUrl(path, after);
      return beforeUrl || afterUrl ? { before: beforeUrl, after: afterUrl } : null;
    };

    if (isImage(path) && !isSvg(path)) {
      const drawn = await images();
      return drawn ? { kind: "image", ...drawn } : { kind: "binary" };
    }

    if (status === "?") {
      const { size } = await lstat(resolve(cwd, path));
      if (size > MAX_DIFF_BYTES) return { kind: "too-large", bytes: size };
      const content = await readWorktreeFile(cwd, path);
      return isBinary(content) ? { kind: "binary" } : { kind: "added", content: content.toString("utf-8") };
    }

    const patch = await runGitBuffer(cwd, [
      "diff",
      ...DIFF_FLAGS,
      FULL_CONTEXT,
      ...(request.ignoreWhitespace ? ["-w"] : []),
      ...resolved.args,
      "--",
      ...(previousPath ? [previousPath, path] : [path]),
    ]);
    if (patch.length > MAX_DIFF_BYTES) return { kind: "too-large", bytes: patch.length };
    const text = patch.toString("utf-8");
    const body = text.search(/^@@ /m);
    if (body < 0 && /^(Binary files |GIT binary patch)/m.test(text)) return { kind: "binary" };
    const drawn = isSvg(path) ? await images() : null;
    return drawn ? { kind: "image", ...drawn, patch: text } : { kind: "patch", patch: text };
  } catch (err) {
    return { kind: "error", error: err instanceof Error ? err.message : String(err) };
  }
}

// ---------------------------------------------------------------------------
// Status, listing and search

export async function readStatus(projectRoot: string): Promise<ForkStatusMap> {
  try {
    const cwd = await realpath(resolve(projectRoot));
    if (await isBareRepo(cwd)) return {};
    const out = await runGit(cwd, ["status", "--porcelain=v1", "-uall", "-z"]);
    const fields = out.split("\0");
    // Status paths are relative to the repository, the tree to the opened folder.
    const prefix = (await gitLine(cwd, ["rev-parse", "--show-prefix"])) ?? "";
    const map: ForkStatusMap = {};
    for (let i = 0; i < fields.length; i += 1) {
      const field = fields[i]!;
      if (field.length < 4) continue;
      const code = field.slice(0, 2);
      const path = field.slice(3);
      if (code[0] === "R" || code[0] === "C") i += 1;
      if (prefix && !path.startsWith(prefix)) continue;
      map[path.slice(prefix.length)] =
        code === "??"
          ? "?"
          : code.includes("U") || code === "AA" || code === "DD"
            ? "U"
            : code.includes("D")
              ? "D"
              : code.includes("R")
                ? "R"
                : code.includes("A")
                  ? "A"
                  : "M";
    }
    return map;
  } catch {
    return {};
  }
}

/** Every file git knows about, plus new files it does not ignore. */
export async function listTrackedFiles(cwd: string, ref: string | null): Promise<string[]> {
  const out = ref
    ? await runGit(cwd, ["ls-tree", "-r", "-z", "--name-only", ref])
    : await runGit(cwd, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  return [...new Set(out.split("\0").filter(Boolean))];
}

const MAX_GREP_MATCHES = 500;

/** Case-insensitive literal search in file contents. */
export async function grepFiles(
  projectRoot: string,
  query: string,
  ref: string | null,
): Promise<ForkGrepResult> {
  if (query.trim().length < 2) return { matches: [], truncated: false };
  try {
    const cwd = await realpath(resolve(projectRoot));
    const treeRef = ref ? safeRef(ref) : (await isBareRepo(cwd)) ? await defaultBrowseRef(cwd) : null;
    const out = await runGit(
      cwd,
      [
        "grep",
        "-n",
        "-z",
        "-I",
        "-i",
        "-F",
        "--no-color",
        "--max-count=40",
        ...(treeRef ? [] : ["--untracked"]),
        "-e",
        query,
        ...(treeRef ? [treeRef] : []),
      ],
      { okCodes: [1], timeoutMs: 15_000 },
    );
    const matches: ForkGrepMatch[] = [];
    for (const row of out.split("\n")) {
      const [name, line, ...rest] = row.split("\0");
      if (!name || !line || rest.length === 0) continue;
      if (matches.length >= MAX_GREP_MATCHES) return { matches, truncated: true };
      matches.push({
        path: treeRef ? name.slice(treeRef.length + 1) : name,
        line: Number(line),
        text: rest.join("\0").slice(0, 400),
      });
    }
    return { matches, truncated: false };
  } catch (err) {
    return { matches: [], truncated: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function fetchRepo(projectRoot: string): Promise<{ ok: boolean; error?: string }> {
  try {
    await runGit(await realpath(resolve(projectRoot)), ["fetch", "--all", "--prune"], { timeoutMs: 60_000 });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
