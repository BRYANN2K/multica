// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FORK_WORKTREE_HEAD, type ForkReviewScope } from "../../shared/fork-workbench";
import { listDirectory, readProjectFile, scorePath, searchFiles } from "./files";
import { grepFiles, listChanges, listGitRefs, readFileDiff, readStatus, safeRef } from "./git";
import { parseLsof } from "./local-servers";
import { matchSources, repoKey, resolveProjectSources } from "./sources";

let repo = "";
const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: repo, encoding: "utf-8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } });
const write = (path: string, content: string | Buffer) => writeFileSync(join(repo, path), content);
const diff = (scope: ForkReviewScope, path: string, status: "M" | "A" | "D" | "R" | "?", previousPath?: string) =>
  readFileDiff({ projectRoot: repo, scope, file: { path, status, previousPath }, ignoreWhitespace: false });

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1]);
const LONG = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`);

beforeAll(() => {
  repo = realpathSync(mkdtempSync(join(tmpdir(), "fork-git-")));
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "T");
  mkdirSync(join(repo, "src"));
  write("src/long.txt", `${LONG.join("\n")}\n`);
  write("src/old name.ts", "export const a = 1;\nexport const b = 2;\nexport const c = 3;\n");
  write("été.md", "bonjour\n");
  write("spaces.txt", "a b\n");
  write("logo.png", PNG);
  write("gone.txt", "bye\n");
  git("add", ".");
  git("commit", "-qm", "first");
  git("switch", "-qc", "feature");
  write("src/long.txt", `${LONG.map((l, i) => (i === 30 ? "changed" : l)).join("\n")}\n`);
  git("mv", "src/old name.ts", "src/new name.ts");
  git("rm", "-q", "gone.txt");
  git("commit", "-qam", "second");
  // Left uncommitted: one staged edit, one unstaged edit, new files.
  write("été.md", "bonjour\nmonde\n");
  git("add", "été.md");
  write("spaces.txt", "a    b\n");
  write("logo.png", Buffer.concat([PNG, PNG]));
  write("new file.txt", "one\ntwo\n");
  symlinkSync("/etc", join(repo, "escape"));
});
afterAll(() => rmSync(repo, { recursive: true, force: true }));

describe("listChanges", () => {
  it("compares a branch with its fork point, renames and deletions included", async () => {
    const result = await listChanges(repo, { kind: "branch", base: "main", head: "feature" });
    expect(result.ok).toBe(true);
    expect(result.files.map(({ path, previousPath, status, additions, deletions }) =>
      [status, previousPath ?? path, path, additions, deletions])).toEqual([
      ["D", "gone.txt", "gone.txt", 0, 1],
      ["M", "src/long.txt", "src/long.txt", 1, 1],
      ["R", "src/old name.ts", "src/new name.ts", 0, 0],
    ]);
  });

  it("adds uncommitted work when the head is the checkout on disk", async () => {
    const result = await listChanges(repo, { kind: "branch", base: "main", head: FORK_WORKTREE_HEAD });
    const paths = result.files.map((f) => f.path);
    expect(paths).toContain("src/long.txt");
    expect(paths).toContain("été.md");
    expect(result.files.find((f) => f.path === "new file.txt")).toMatchObject({ status: "?", additions: 2 });
  });

  it("separates staged from unstaged work", async () => {
    const staged = await listChanges(repo, { kind: "working", area: "staged" });
    expect(staged.files.map((f) => f.path)).toEqual(["été.md"]);
    const unstaged = await listChanges(repo, { kind: "working", area: "unstaged" });
    expect(unstaged.files.map((f) => f.path)).toEqual(["escape", "logo.png", "new file.txt", "spaces.txt"]);
    expect(unstaged.files.find((f) => f.path === "logo.png")?.binary).toBe(true);
  });

  it("drops files whose only change is whitespace when asked to", async () => {
    const scope = { kind: "working", area: "all" } as const;
    expect((await listChanges(repo, scope)).files.map((f) => f.path)).toContain("spaces.txt");
    expect((await listChanges(repo, scope, true)).files.map((f) => f.path)).not.toContain("spaces.txt");
  });

  it("shows a root commit as all additions", async () => {
    const sha = git("rev-parse", "main").trim();
    const result = await listChanges(repo, { kind: "commit", sha });
    expect(result.files).toHaveLength(6);
    expect(result.files.every((f) => f.status === "A")).toBe(true);
  });

  it("changes the signature when an uncommitted file is edited again", async () => {
    const scope = { kind: "working", area: "all" } as const;
    const signature = async () => (await listChanges(repo, scope)).files.find((f) => f.path === "spaces.txt")!.signature;
    const first = await signature();
    expect(await signature()).toBe(first);
    write("spaces.txt", "a    b c\n");
    expect(await signature()).not.toBe(first);
    write("spaces.txt", "a    b\n");
  });

  it("reports a ref that does not exist instead of an empty review", async () => {
    const result = await listChanges(repo, { kind: "branch", base: "nope", head: "feature" });
    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();
  });
});

describe("readFileDiff", () => {
  it("carries the whole file as context", async () => {
    const result = await diff({ kind: "branch", base: "main", head: "feature" }, "src/long.txt", "M");
    if (result.kind !== "patch") throw new Error(result.kind);
    expect(result.patch).toContain("\n line 1\n");
    expect(result.patch).toContain("\n line 60\n");
    expect(result.patch).toContain("\n-line 31\n+changed\n");
  });

  it("reads accented, untracked and image files", async () => {
    const scope = { kind: "working", area: "all" } as const;
    expect(await diff(scope, "été.md", "M")).toMatchObject({ kind: "patch" });
    expect(await diff(scope, "new file.txt", "?")).toEqual({ kind: "added", content: "one\ntwo\n" });
    const image = await diff(scope, "logo.png", "M");
    if (image.kind !== "image") throw new Error(image.kind);
    expect(image.before).toMatch(/^data:image\/png/);
    expect(image.after).not.toBe(image.before);
  });

  it("refuses to read outside the project", async () => {
    const result = await diff({ kind: "working", area: "all" }, "../outside.txt", "?");
    expect(result.kind).toBe("error");
  });
});

describe("status, refs and search", () => {
  it("maps each changed path to its state", async () => {
    expect(await readStatus(repo)).toMatchObject({ "été.md": "M", "new file.txt": "?", "spaces.txt": "M" });
  });

  it("does not invent a base for a local-only checkout", async () => {
    const refs = await listGitRefs(repo);
    expect(refs).toMatchObject({ ok: true, currentBranch: "feature", defaultBase: "", isBare: false });
    expect(refs.recentCommits.map((c) => c.subject)).toEqual(["second", "first"]);
  });

  it("uses the remote default even with a dev branch present", async () => {
    git("update-ref", "refs/remotes/origin/dev", "HEAD");
    git("update-ref", "refs/remotes/origin/trunk", "main");
    git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
    expect((await listGitRefs(repo)).defaultBase).toBe("origin/trunk");
  });

  it("finds text in tracked and new files", async () => {
    const { matches } = await grepFiles(repo, "TWO", null);
    expect(matches).toEqual([{ path: "new file.txt", line: 2, text: "two" }]);
    expect((await grepFiles(repo, "absent-word", null)).matches).toEqual([]);
    expect((await grepFiles(repo, "line 31", "main")).matches[0]).toMatchObject({ path: "src/long.txt", line: 31 });
  });

  it("rejects refs that could be read as options", () => {
    expect(() => safeRef("--output=/tmp/x")).toThrow();
    expect(safeRef("feat/a#1")).toBe("feat/a#1");
  });
});

describe("files", () => {
  it("lists folders first and will not follow a link out of the project", async () => {
    expect((await listDirectory(repo)).map((e) => e.name)[1]).toBe("src");
    await expect(listDirectory(repo, "escape")).rejects.toThrow(/escapes/);
    expect((await readProjectFile(repo, "escape/hosts")).ok).toBe(false);
  });

  it("finds files by name before files by folder", async () => {
    expect((await searchFiles(repo, "new"))[0]).toBe("new file.txt");
    expect(scorePath("src/components/button.tsx", "button")!).toBeGreaterThan(scorePath("button/readme.md", "button")!);
    expect(scorePath("src/a.ts", "zzz")).toBeNull();
  });

  it("counts lines without the trailing newline", async () => {
    expect(await readProjectFile(repo, "src/long.txt")).toMatchObject({ ok: true, lineCount: 60 });
  });
});

describe("discovery helpers", () => {
  it("matches ssh and https remotes of the same repository", () => {
    expect(repoKey("git@github.com:Acme/App.git")).toBe("acme/app");
    expect(repoKey("https://github.com/acme/app")).toBe("acme/app");
    const entry = { name: "app", path: "/p", isGitRepo: true, branch: "main", remoteKey: "acme/app", source: "projects" as const };
    expect(matchSources([entry], ["https://github.com/Acme/App"], [])).toEqual([entry]);
    expect(matchSources([entry], ["https://github.com/acme/other"], [])).toEqual([]);
  });

  it("finds a project folder outside the scanned places", async () => {
    const found = await resolveProjectSources({ repoUrls: [], localDirs: [repo, join(repo, "missing")] });
    expect(found).toMatchObject([{ path: repo, isGitRepo: true, branch: "feature" }]);
  });

  it("keeps web servers and skips the rest", () => {
    const out = "p1\ncnode\nn127.0.0.1:5173\nn*:9229\np2\ncpostgres\nn*:5433\np3\ncnode\nn[::1]:5173\n";
    expect(parseLsof(out)).toEqual([{ pid: "1", command: "node", port: 5173 }]);
  });
});
