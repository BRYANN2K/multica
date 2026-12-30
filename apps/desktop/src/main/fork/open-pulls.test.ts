// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { ForkPullRequest } from "../../shared/fork-workbench";

const here = vi.hoisted(() => ({ bare: "" }));
vi.mock("./pulls", async (original) => {
  const actual = await original<typeof import("./pulls")>();
  return { ...actual, readPulls: async (_repo: string, pulls: ForkPullRequest[]) => actual.readPullsIn(here.bare, pulls) };
});

import { readOpenPulls } from "./open-pulls";

let root = "";
let work = "";
const run = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf-8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } }).trim();

function change(number: number, from: string, files: Record<string, string>) {
  run(work, "switch", "-qc", `b-${number}`, from);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(work, path, ".."), { recursive: true });
    writeFileSync(join(work, path), content);
  }
  run(work, "add", "-A");
  run(work, "commit", "-qm", `change ${number}`);
  run(work, "push", "-q", "origin", `+b-${number}`, `+b-${number}:refs/pull/${number}/head`);
}

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fork-open-pulls-")));
  const origin = join(root, "origin.git");
  work = join(root, "work");
  here.bare = join(root, "cache.git");
  run(root, "init", "-q", "--bare", "-b", "main", origin);
  run(root, "clone", "-q", origin, work);
  run(work, "config", "user.email", "t@example.com");
  run(work, "config", "user.name", "T");
  writeFileSync(join(work, ".gitattributes"), "schema/** linguist-generated\n");
  run(work, "add", "-A");
  run(work, "commit", "-qm", "first");
  run(work, "push", "-q", "origin", "HEAD:main");
  change(1, "main", { "src/a.ts": "one\n", "pnpm-lock.yaml": "1\n", "schema/api.ts": "1\n" });
  change(2, "b-1", { "src/a.ts": "two\n", "src/b.ts": "two\n" });
  change(3, "main", { "src/b.ts": "three\n", "pnpm-lock.yaml": "3\n" });
  run(root, "clone", "-q", "--bare", origin, here.bare);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

it("gives each one its files, without the generated ones, and what it is built on", async () => {
  const read = await readOpenPulls("acme/app", [1, 2, 3]);
  expect(read.map(({ number, builtOn }) => [number, builtOn])).toEqual([[1, []], [2, [1]], [3, []]]);
  expect(read[0]!.files).toEqual(["src/a.ts"]);
  expect(read[1]!.files).toContain("src/b.ts");
  expect(read[2]!.files).toEqual(["src/b.ts"]);
});

it("leaves out the one whose code is not here", async () => {
  expect((await readOpenPulls("acme/app", [3, 99])).map(({ number }) => number)).toEqual([3]);
});
