// @vitest-environment node
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ForkPullCode, ForkPullRequest } from "../../shared/fork-workbench";
import { readCheckout, readPullsIn } from "./pulls";

let root = "";
let work = "";
let bare = "";
const run = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf-8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } }).trim();
const git = (...args: string[]) => run(work, ...args);
const write = (path: string, content: string) => writeFileSync(join(work, path), content);
const commit = (message: string) => {
  git("add", "-A");
  git("commit", "-qm", message);
};
/** What GitHub does when a pull request gets commits. */
const send = (number: number, branch: string) => git("push", "-q", "origin", `+${branch}`, `+${branch}:refs/pull/${number}/head`);

const LINES = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`);
const page = (changes: Record<number, string>) => `${LINES.map((line, i) => changes[i + 1] ?? line).join("\n")}\n`;

const pull = (number: number, branch: string, patch: Partial<ForkPullRequest> = {}): ForkPullRequest => ({
  number,
  branch,
  baseBranch: "dev",
  open: true,
  additions: 1,
  deletions: 1,
  changedFiles: 1,
  ...patch,
});
const read = async (request: ForkPullRequest) => {
  const { pulls, offline } = await readPullsIn(bare, [request]);
  expect(offline).toBeNull();
  const [code] = pulls;
  if (!code?.ok) throw new Error(code?.error);
  return code as Extract<ForkPullCode, { ok: true }>;
};

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fork-pulls-")));
  const origin = join(root, "origin.git");
  bare = join(root, "cache.git");
  work = join(root, "work");
  run(root, "init", "-q", "--bare", "-b", "main", origin);
  run(root, "clone", "-q", origin, work);
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "T");
  write("page.txt", page({}));
  write("CHANGELOG.md", "start\n");
  commit("first");
  git("push", "-q", "origin", "HEAD:main");
  git("switch", "-qc", "dev");
  write("dev-only.txt", "dev\n");
  commit("dev is ahead of main");
  git("push", "-q", "origin", "dev");
  run(root, "clone", "-q", "--bare", origin, bare);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("readPullsIn", () => {
  it("finds the branch a pull request goes to, and only its own changes", async () => {
    git("switch", "-qc", "one", "dev");
    write("page.txt", page({ 20: "mine" }));
    commit("mine");
    send(1, "one");
    const code = await read(pull(1, "one"));
    expect(code.baseBranch).toBe("dev");
    expect(code.headSha).toBe(git("rev-parse", "one"));
    expect(code.files.map(({ path, additions, deletions }) => [path, additions, deletions])).toEqual([["page.txt", 1, 1]]);
    expect(code.conflicts).toEqual([]);
  });

  it("prioritizes the PR target, then the selection, then the bare clone default", async () => {
    const target = await read(pull(1, "one", { selectedBase: "main" }));
    expect(target.baseBranch).toBe("dev");
    const chosen = await read(pull(1, "one", { baseBranch: undefined, selectedBase: "dev" }));
    expect(chosen.baseBranch).toBe("dev");
    const fallback = await read(pull(1, "one", { baseBranch: undefined }));
    expect(fallback.baseBranch).toBe("main");
  });

  it("asks nobody to read a file twice because its base moved", async () => {
    const before = (await read(pull(1, "one"))).files[0]!.signature;
    git("switch", "-q", "dev");
    write("page.txt", page({ 2: "somebody else" }));
    commit("elsewhere in the same file");
    git("push", "-q", "origin", "dev");
    git("switch", "-q", "one");
    git("merge", "-q", "--no-edit", "dev");
    send(1, "one");
    const taken = await read(pull(1, "one"));
    expect(taken.files.map(({ path }) => path)).toEqual(["page.txt"]);
    expect(taken.files[0]!.signature).toBe(before);

    write("page.txt", page({ 2: "somebody else", 20: "mine, again" }));
    commit("a real change");
    send(1, "one");
    expect((await read(pull(1, "one"))).files[0]!.signature).not.toBe(before);
  });

  it("names the files that stop a merge", async () => {
    git("switch", "-qc", "two", "dev");
    write("CHANGELOG.md", "start\ntwo\n");
    commit("two");
    send(2, "two");
    git("switch", "-q", "dev");
    write("CHANGELOG.md", "start\ndev\n");
    commit("dev writes there too");
    git("push", "-q", "origin", "dev");
    expect((await read(pull(2, "two", { deletions: 0 }))).conflicts).toEqual(["CHANGELOG.md"]);
  });

  it("still shows a pull request once merged, squashed or not", async () => {
    git("switch", "-qc", "three", "dev");
    appendFileSync(join(work, "dev-only.txt"), "three\n");
    commit("three");
    send(3, "three");
    git("switch", "-q", "dev");
    git("merge", "-q", "--no-ff", "--no-edit", "three");
    git("switch", "-qc", "four");
    write("four.txt", "four\n");
    commit("four");
    send(4, "four");
    git("switch", "-q", "dev");
    git("merge", "-q", "--squash", "four");
    commit("four, squashed");
    git("push", "-q", "origin", "dev");
    git("push", "-q", "origin", "--delete", "three", "four");
    const merged = { open: false, deletions: 0 };
    expect((await read(pull(3, "three", merged))).files.map(({ path }) => path)).toEqual(["dev-only.txt"]);
    expect((await read(pull(4, "four", merged))).files.map(({ path }) => path)).toEqual(["four.txt"]);
  });

  it("says so when the commits are not here, without losing the others", async () => {
    const { pulls, offline } = await readPullsIn(bare, [pull(1, "one"), pull(99, "nowhere", { open: false })]);
    expect(offline).not.toBeNull();
    expect(pulls.map(({ number, ok }) => [number, ok])).toEqual([[1, true], [99, false]]);
  });
});

describe("readCheckout", () => {
  it("lists what is not committed, and every branch made there that is ahead", async () => {
    git("switch", "-q", "two");
    write("draft.txt", "draft\n");
    git("remote", "set-head", "origin", "dev");
    const found = await readCheckout(work);
    expect(found).toMatchObject({ branch: "two", uncommitted: 1 });
    const names = found!.branches.map(({ name }) => name);
    expect(names).toEqual(expect.arrayContaining(["one", "two"]));
    expect(names).not.toContain("dev");
    rmSync(join(work, "draft.txt"));
  });
});
