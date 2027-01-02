// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

const spy = vi.hoisted(() => ({ calls: [] as string[], root: "" }));
vi.mock("node:os", async (original) => {
  const os = await original<typeof import("node:os")>();
  const home = (await import("node:fs")).mkdtempSync(`${os.tmpdir()}/fork-branches-home-`);
  return { ...os, homedir: () => home };
});
vi.mock("./git", async (original) => {
  const git = await original<typeof import("./git")>();
  return {
    ...git,
    runGit: (cwd: string, args: string[], options?: object) => (spy.calls.push(args[0]!), git.runGit(cwd, args, options)),
    gitLine: (cwd: string, args: string[]) => (spy.calls.push(args[0]!), git.gitLine(cwd, args)),
  };
});
vi.mock("./sources", async (original) => ({
  ...(await original<typeof import("./sources")>()),
  listSources: async () => (spy.root ? [{ path: spy.root, isBare: true, remoteKey: "acme/shop" }] : []),
}));

import { listBranches, readBranches } from "./branches";

let root = "";
let work = "";
const run = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf-8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_COMMITTER_DATE: "2026-01-05T10:00:00Z" } }).trim();
let n = 0;
const commit = (...message: string[]) => {
  writeFileSync(join(work, `f${++n}.txt`), "x\n");
  run(work, "add", "-A");
  run(work, "commit", "-q", ...message.flatMap((m) => ["-m", m]));
};

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fork-branches-")));
  const origin = join(root, "origin.git");
  work = join(root, "work");
  run(root, "init", "-q", "--bare", "-b", "main", origin);
  run(root, "clone", "-q", origin, work);
  run(work, "config", "user.email", "t@example.com");
  run(work, "config", "user.name", "T");
  commit("first");
  run(work, "push", "-q", "origin", "HEAD:main");
  run(work, "switch", "-qc", "dev");
  commit("feat: one (#1)");
  commit("feat: two (#2)");
  // A release squashed into one commit.
  run(work, "switch", "-qc", "staging", "main");
  commit("release (#3)", "* feat: one (#1)\n* feat: two (#2)");
  run(work, "switch", "-q", "dev");
  commit("feat: four (#4)");
  commit("a word");
  run(work, "switch", "-qc", "side");
  commit("a step");
  run(work, "switch", "-q", "dev");
  run(work, "merge", "-q", "--no-ff", "-m", "Merge pull request #5 from acme/side", "-m", "feat: five", "side");
  // Another way to release: the branch is merged as it is, twice.
  run(work, "switch", "-qc", "trial", "main");
  run(work, "merge", "-q", "--no-ff", "-m", "Merge pull request #6 from acme/dev", "-m", "Release", "dev~2");
  run(work, "merge", "-q", "--no-ff", "-m", "Merge branch 'dev' into trial", "dev");
  run(work, "push", "-q", "origin", "dev", "staging", "trial");
  const bare = join(root, "cache.git");
  run(root, "clone", "-q", "--bare", origin, bare);
  spy.root = bare;
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

it("AC-P3-1, AC-P3-6: counts what each branch waits for, and writes nothing to the remote", async () => {
  const before = run(join(root, "origin.git"), "show-ref");
  const { here, offline, readAt, branches } = await readBranches("acme/shop", ["dev", "staging", "main", "nowhere"]);
  expect([here, offline]).toEqual([true, null]);
  expect(readAt).toBeGreaterThan(Date.now() - 60_000);
  expect(branches.map(({ name, at }) => [name, at])).toEqual(["dev", "staging", "main"].map((name) => [name, Date.parse("2026-01-05T10:00:00Z")]));
  expect(branches.map(({ behind }) => behind)).toEqual([
    null,
    { pulls: [{ number: 5, title: "feat: five" }, { number: 4, title: "feat: four" }], others: 1 },
    { pulls: [{ number: 3, title: "release" }], others: 0 },
  ]);
  expect(run(join(root, "origin.git"), "show-ref")).toBe(before);
  expect([...new Set(spy.calls)].filter((command) => !["rev-parse", "fetch", "log", "config", "symbolic-ref"].includes(command))).toEqual([]);
});

it("counts what a release brought, not the release itself", async () => {
  const { branches } = await readBranches("acme/shop", ["dev", "trial", "main"]);
  expect(branches.map(({ behind }) => behind && { pulls: behind.pulls.map(({ number }) => number).sort(), others: behind.others })).toEqual([
    null,
    { pulls: [], others: 0 },
    { pulls: [1, 2, 4, 5], others: 1 },
  ]);
});

it("names every branch of the repository, for its settings", async () => {
  expect(await listBranches("acme/shop")).toEqual(["dev", "main", "staging", "trial"]);
  expect(await listBranches("acme/other")).toEqual([]);
});

it("AC-P3-2: says that the remote does not answer, with the last known state", async () => {
  run(spy.root, "remote", "set-url", "origin", join(root, "gone.git"));
  const { offline, readAt, branches } = await readBranches("acme/shop", ["dev", "staging"]);
  expect(offline).not.toBeNull();
  expect(readAt).not.toBeNull();
  expect(branches).toHaveLength(2);
});

it("AC-P3-2: says that the repository is not here", async () => {
  expect(await readBranches("acme/other", ["dev"])).toEqual({ here: false, branches: [], offline: null, readAt: null });
});
