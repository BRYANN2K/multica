import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { conflictingFiles, forkStatus, listedFiles, missingFiles } from "./fork-status.mjs";

const PAGE = "# Fork\n\n| `not/this.ts` | a |\n\n## Shared files\n\n| File | Features |\n| --- | --- |\n| `a.txt` | x |\n| `locales/*/*.json` | y |\n";

test("reads the files of the table, and only those", () => {
  assert.deepEqual(listedFiles(PAGE), ["a.txt", "locales/*/*.json"]);
});

test("a pattern names the files it covers", () => {
  assert.deepEqual(missingFiles(["a.txt", "locales/fr/chat.json", "b.txt"], listedFiles(PAGE)), ["b.txt"]);
});

test("stops at the messages, and names a file once", () => {
  assert.deepEqual(conflictingFiles("tree\0b.txt\0a.txt\0b.txt\0\x001\0a.txt\0CONFLICT\0"), ["a.txt", "b.txt"]);
});

test("counts the same twice and leaves the repository as it was", () => {
  const cwd = mkdtempSync(join(tmpdir(), "fork-status-test-"));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" });
  const commit = (files) => {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(cwd, name), text);
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@example.test", "commit", "-qm", "change");
  };
  try {
    git("init", "-q", "-b", "original");
    commit({ "a.txt": "1\n", "b.txt": "1\n2\n3\n4\n5\n6\n7\n8\n", "FORK.md": PAGE });
    git("switch", "-qc", "fork");
    commit({ "a.txt": "fork\n", "b.txt": "fork\n2\n3\n4\n5\n6\n7\n8\n" });
    git("switch", "-q", "original");
    commit({ "a.txt": "original\n", "b.txt": "1\n2\n3\n4\n5\n6\n7\noriginal\n" });
    git("switch", "-q", "fork");

    const before = [git("status", "--porcelain"), git("count-objects")];
    const first = forkStatus({ cwd, upstream: "original" });
    assert.deepEqual(first, { behind: 1, conflicts: ["a.txt"], unlisted: ["b.txt"] });
    assert.deepEqual(forkStatus({ cwd, upstream: "original" }), first);
    assert.deepEqual([git("status", "--porcelain"), git("count-objects")], before);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
