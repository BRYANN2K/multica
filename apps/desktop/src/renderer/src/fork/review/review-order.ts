// The order to read the files of a pull request in, each with the reason for
// its place. Computed from what is written: no score, and no guess.

import { isGenerated } from "@multica/core/projects/open-pulls";
import type { ForkChangedFile } from "@shared/fork-workbench";
import { isRead, isSupporting, isTest } from "./review-model";

export type ReadingReason =
  /** Read before, and changed since. */
  | { kind: "moved" }
  /** Named by a criterion that is not held, or by its proof or verdict. */
  | { kind: "refused"; ids: string[] }
  /** Other open pull requests change it too. */
  | { kind: "shared"; numbers: number[] }
  /** Code no test of this change is named after. */
  | { kind: "untested" }
  | { kind: "tested" }
  | { kind: "test" }
  | { kind: "supporting" }
  | { kind: "deleted" }
  | { kind: "generated" };

export interface ReadingLine {
  file: ForkChangedFile;
  reason: ReadingReason;
  read: boolean;
}

/** All that is written about a criterion that is not held. */
export interface RefusedCriterion {
  id: string;
  text: string;
}

const ORDER: ReadingReason["kind"][] = ["moved", "refused", "shared", "untested", "tested", "test", "supporting", "deleted", "generated"];

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
/** `total` for `total.ts`, `total.test.ts`, `total_test.go` and `test_total.py`. */
const stem = (path: string) =>
  baseName(path)
    .replace(/\.[^.]+$/, "")
    .replace(/[._-](test|spec|stories)$/i, "")
    .replace(/^test[_-]/i, "")
    .toLowerCase();

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether a text names a file, or the test that has its name. */
function names(text: string, path: string): boolean {
  const alone = (name: string) => new RegExp(`(?<![\\w.-])${escaped(name)}(?![\\w-]|\\.\\w)`, "i").test(text);
  if (alone(baseName(path))) return true;
  return [...text.matchAll(/[\w./-]+\.\w+/g)].some(([found]) => isTest(found) && stem(found) === stem(path));
}

export function readingOrder(
  files: readonly ForkChangedFile[],
  { viewed, refused, shared }: { viewed: Record<string, string>; refused: readonly RefusedCriterion[]; shared: ReadonlyMap<string, readonly number[]> },
): ReadingLine[] {
  const tested = new Set(files.filter(({ path, status }) => isTest(path) && status !== "D").map(({ path }) => stem(path)));
  const reasonOf = (file: ForkChangedFile): ReadingReason => {
    const { path, status } = file;
    if (viewed[path] !== undefined && !isRead(file, viewed)) return { kind: "moved" };
    if (isGenerated(path)) return { kind: "generated" };
    const ids = refused.filter(({ text }) => names(text, path)).map(({ id }) => id);
    if (ids.length > 0) return { kind: "refused", ids };
    const numbers = shared.get(path);
    if (numbers?.length) return { kind: "shared", numbers: [...numbers] };
    if (status === "D") return { kind: "deleted" };
    if (isTest(path)) return { kind: "test" };
    if (isSupporting(path)) return { kind: "supporting" };
    return { kind: tested.has(stem(path)) ? "tested" : "untested" };
  };
  const size = ({ additions, deletions }: ForkChangedFile) => additions + deletions;
  return files
    .map((file) => ({ file, reason: reasonOf(file), read: isRead(file, viewed) }))
    .sort((a, b) => ORDER.indexOf(a.reason.kind) - ORDER.indexOf(b.reason.kind) || size(b.file) - size(a.file) || a.file.path.localeCompare(b.file.path));
}

/** The files of a pull request that others change, with their numbers. */
export function sharedFiles(others: readonly { number: number; files: readonly string[] }[]): Map<string, number[]> {
  const found = new Map<string, number[]>();
  for (const { number, files } of others) {
    for (const path of files) {
      const numbers = found.get(path);
      if (numbers) numbers.push(number);
      else found.set(path, [number]);
    }
  }
  return found;
}
