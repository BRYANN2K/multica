#!/usr/bin/env node
// Says how far this fork is from the original, without changing anything:
// the commits behind, the files a merge would conflict on, and the files both
// sides changed that FORK.md does not name.
//
// The merge is computed in memory (`git merge-tree`), in a temporary object
// store, so neither the checkout nor the repository gains a file.
//
// Usage:
//   git fetch upstream
//   node scripts/fork-status.mjs [--upstream upstream/main] [--head HEAD] [--json]
//
// Exit codes: 0 counted, 2 the check could not run.

import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** The paths, or path patterns, in the first column of FORK.md's file table. */
export function listedFiles(markdown) {
  const [, table = ""] = markdown.split(/^## Shared files$/m);
  return [...table.matchAll(/^\| `([^`]+)` \|/gm)].map((match) => match[1]);
}

/** `*` stands for one part of a path, or a piece of it. */
const matcher = (pattern) =>
  new RegExp(`^${pattern.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")}$`);

export function missingFiles(shared, listed) {
  const patterns = listed.map(matcher);
  return shared.filter((file) => !patterns.some((pattern) => pattern.test(file)));
}

/** `git merge-tree --name-only -z`: the tree, the conflicting files, an empty field, the messages. */
export function conflictingFiles(output) {
  const [, ...rest] = output.split("\0");
  const end = rest.indexOf("");
  return [...new Set(end === -1 ? rest : rest.slice(0, end))].filter(Boolean).sort();
}

export function forkStatus({ cwd = ROOT, upstream = "upstream/main", head = "HEAD" } = {}) {
  const git = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim();
  const base = git("merge-base", head, upstream);
  const changed = (to) => git("diff", "--name-only", base, to).split("\n").filter(Boolean);

  const objects = resolve(cwd, git("rev-parse", "--git-path", "objects"));
  const scratch = mkdtempSync(join(tmpdir(), "fork-status-"));
  let merge;
  try {
    merge = spawnSync("git", ["merge-tree", "--write-tree", "--name-only", "-z", head, upstream], {
      cwd,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, GIT_OBJECT_DIRECTORY: scratch, GIT_ALTERNATE_OBJECT_DIRECTORIES: objects },
    });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  // 0: a clean merge, 1: conflicts, anything else: git could not merge.
  if (merge.status !== 0 && merge.status !== 1) throw new Error(merge.stderr || "git merge-tree failed");

  const ours = new Set(changed(head));
  const shared = changed(upstream).filter((file) => ours.has(file));
  return {
    behind: Number(git("rev-list", "--count", `${head}..${upstream}`)),
    conflicts: merge.status === 0 ? [] : conflictingFiles(merge.stdout),
    unlisted: missingFiles(shared, listedFiles(readFileSync(join(cwd, "FORK.md"), "utf8"))),
  };
}

function option(name) {
  const at = process.argv.indexOf(name);
  return at === -1 ? undefined : process.argv[at + 1];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const status = forkStatus({ upstream: option("--upstream"), head: option("--head") });
    if (process.argv.includes("--json")) {
      console.log(JSON.stringify(status, null, 2));
    } else {
      console.log(`${status.behind} commits behind`);
      console.log(`${status.conflicts.length} files would conflict`);
      for (const file of status.conflicts) console.log(`  ${file}`);
      if (status.unlisted.length > 0) {
        console.log(`Changed by both sides, and missing from FORK.md:`);
        for (const file of status.unlisted) console.log(`  ${file}`);
      }
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 2;
  }
}
