// @vitest-environment node
import { englishT } from "../shared/english-t";
import { describe, expect, it } from "vitest";
import type { ForkChangedFile, ForkGitRefsResult } from "@shared/fork-workbench";
import { scopeCandidates } from "../shared/queries";
import {
  foldRows,
  notesToMarkdown,
  parsePatch,
  placeNote,
  rowsFromPatch,
  startsFolded,
  treeOrder,
  treeRows,
  type ReviewNote,
} from "./review-model";

const file = (path: string, extra: Partial<ForkChangedFile> = {}): ForkChangedFile => ({
  path,
  status: "M",
  additions: 1,
  deletions: 1,
  binary: false,
  signature: "x",
  ...extra,
});

const context = (count: number, from = 1) => Array.from({ length: count }, (_, i) => ` line ${from + i}`);
const PATCH = [
  "diff --git a/a.ts b/a.ts",
  "--- a/a.ts",
  "+++ b/a.ts",
  "@@ -1,41 +1,41 @@",
  ...context(20),
  "-const total = price * 2;",
  "+const total = price * 3;",
  ...context(20, 22),
  "\\ No newline at end of file",
  "",
].join("\n");

describe("patch rows", () => {
  it("skips the headers, even for code that looks like one", () => {
    expect(parsePatch("--- a/x\n+++ b/x\n@@ -1 +1 @@\n--- old\n+++ new\n")).toEqual([
      { kind: "gap", text: "@@ -1 +1 @@" },
      { kind: "remove", text: "-- old" },
      { kind: "add", text: "++ new" },
    ]);
  });

  it("numbers both sides and marks the changed word", () => {
    const changed = rowsFromPatch(PATCH)[20]!;
    expect([changed.leftLine, changed.rightLine]).toEqual([21, 21]);
    expect(changed.right.parts.some((part) => part.type === "equal")).toBe(true);
  });

  it("does not mark words between two unrelated lines", () => {
    const [row] = rowsFromPatch("@@ -1 +1 @@\n-npx tauri icon app-icon.png\n+It needs neither a Mac nor anything\n");
    expect(row!.left.parts).toHaveLength(1);
    expect(row!.right.parts).toHaveLength(1);
  });

  it("folds unchanged code but never over a note", () => {
    const rows = rowsFromPatch(PATCH);
    const bars = (notes: { after?: [number, number] }[]) =>
      foldRows(rows, notes, false).filter((item) => item.type === "collapse").length;
    expect(bars([])).toBe(2);
    expect(bars([{ after: [3, 3] }])).toBe(1);
    expect(foldRows(rows, [], true)).toHaveLength(rows.length);
  });
});

describe("files", () => {
  const files = [file("src/app/ui/b.ts"), file("src/app/ui/a.ts"), file("README.md"), file("src/index.ts")];

  it("puts a chain of single folders on one row", () => {
    expect(treeRows(files, new Set()).map((row) => `${row.depth}:${row.name}`)).toEqual([
      "0:src",
      "1:app/ui",
      "2:a.ts",
      "2:b.ts",
      "1:index.ts",
      "0:README.md",
    ]);
    expect(treeRows(files, new Set(["src"])).map((row) => row.name)).toEqual(["src", "README.md"]);
    expect(treeOrder(files).map((f) => f.path)).toEqual([
      "src/app/ui/a.ts",
      "src/app/ui/b.ts",
      "src/index.ts",
      "README.md",
    ]);
  });

  it("starts lockfiles and very large diffs folded", () => {
    expect(startsFolded(file("pnpm-lock.yaml"))).toBe(true);
    expect(startsFolded(file("src/a.ts", { additions: 4000 }))).toBe(true);
    expect(startsFolded(file("src/distance.ts"))).toBe(false);
  });
});

describe("opening comparison", () => {
  const refs: ForkGitRefsResult = {
    ok: true,
    isBare: false,
    currentBranch: "feat/x",
    defaultBase: "origin/dev",
    localBranches: ["feat/x"],
    remoteBranches: ["origin/dev", "origin/feat/y"],
    recentCommits: [{ sha: "abc", shortSha: "abc", subject: "s", author: "a", relativeDate: "now" }],
  };

  it("starts with everything the branch adds, finished or not", () => {
    expect(scopeCandidates(refs)[0]).toEqual({ kind: "branch", base: "origin/dev", head: "WORKTREE" });
  });

  it("starts with uncommitted work on the base branch itself", () => {
    expect(scopeCandidates({ ...refs, currentBranch: "dev" }).map((scope) => scope.kind)).toEqual(["working", "commit"]);
  });

  it("does not exclude feature branches by name or guess a missing base", () => {
    const cache = { ...refs, isBare: true, defaultBase: "origin/trunk", localBranches: ["main"] };
    expect(scopeCandidates(cache)[0]).toEqual({ kind: "branch", base: "origin/trunk", head: "main" });
    expect(scopeCandidates({ ...cache, defaultBase: "" }).map((scope) => scope.kind)).toEqual(["commit"]);
    expect(scopeCandidates({ ...refs, defaultBase: "" })[0]).toEqual({ kind: "working", area: "all" });
  });

  it("opens a git cache on its newest feature branch", () => {
    expect(scopeCandidates({ ...refs, isBare: true, localBranches: [] })[0]).toEqual({
      kind: "branch",
      base: "origin/dev",
      head: "origin/feat/y",
    });
  });
});

describe("notes", () => {
  it("follows its line when code moves, and lets go when the line is gone", () => {
    const rows = rowsFromPatch(PATCH);
    const quote = "const total = price * 3;";
    expect(placeNote(rows, { after: [21, 21], quote })).toEqual({ after: [21, 21] });
    expect(placeNote(rows, { after: [12, 12], quote })).toEqual({ after: [21, 21] });
    expect(placeNote(rows, { after: [21, 21], quote: "const total = 0;" })).toBeNull();
    expect(placeNote(rows, { before: [21, 21], quote: "const total = price * 2;" })).toEqual({ before: [21, 21] });
  });

  it("reads as a review, in line order, and survives code with fences", () => {
    const note = (line: number, body: string, quote = "x"): ReviewNote => ({
      id: body,
      path: "a.md",
      after: [line, line],
      quote,
      body,
      comparison: "main ← feat",
      createdAt: 0,
    });
    const text = notesToMarkdown([note(9, "second"), note(2, "first", "```sh")], "Review", englishT);
    expect(text.indexOf("first")).toBeLessThan(text.indexOf("second"));
    expect(text).toContain("`a.md:2`");
    expect(text).toContain("````\n```sh\n````");
  });
});
