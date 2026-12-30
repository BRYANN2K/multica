// Pure model behind the review page: a git patch as rows, changed files as a
// tree, and review notes as text an agent can act on.

import { isGenerated } from "@multica/core/projects/open-pulls";
import type { WorkbenchT } from "../shared/workbench-t";
import {
  collapseUnchangedRows,
  isChangeRow,
  splitDiffFromAddedFile,
  splitDiffFromTraceLines,
  type DiffViewItem,
  type SplitDiffCell,
  type SplitDiffRow,
} from "@multica/views/common/split-diff";
import type { ForkChangedFile, ForkReviewScope } from "@shared/fork-workbench";
import { FORK_WORKTREE_HEAD } from "@shared/fork-workbench";

type PatchLine = { kind: "add" | "remove" | "context" | "gap"; text: string };

export function parsePatch(patch: string): PatchLine[] {
  const lines = patch.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const start = lines.findIndex((line) => line.startsWith("@@ "));
  if (start < 0) return [];
  const out: PatchLine[] = [];
  for (const line of lines.slice(start)) {
    const text = line.slice(1);
    if (line.startsWith("@@ ")) out.push({ kind: "gap", text: line });
    else if (line[0] === "+") out.push({ kind: "add", text });
    else if (line[0] === "-") out.push({ kind: "remove", text });
    else if (line[0] === " ") out.push({ kind: "context", text });
    // What is left is "\ No newline at end of file".
  }
  return out;
}

const plain = (cell: SplitDiffCell): SplitDiffCell =>
  cell.kind === "empty" || cell.kind === "equal"
    ? cell
    : { ...cell, parts: [{ text: cell.text, type: cell.kind }] };

/**
 * Lines are paired by position, so two unrelated lines can face each other.
 * Word marks on those are noise: keep them only when most of the line stayed.
 */
export function quietWordMarks(row: SplitDiffRow): SplitDiffRow {
  if (row.left.kind !== "remove" || row.right.kind !== "add") return row;
  const kept = row.left.parts
    .filter((part) => part.type === "equal")
    .reduce((sum, part) => sum + part.text.trim().length, 0);
  const longest = Math.max(row.left.text.trim().length, row.right.text.trim().length);
  return longest > 0 && kept / longest >= 0.4
    ? row
    : { ...row, left: plain(row.left), right: plain(row.right) };
}

export function rowsFromPatch(patch: string): SplitDiffRow[] {
  return splitDiffFromTraceLines(parsePatch(patch)).flatMap((item) =>
    item.type === "row" ? [quietWordMarks(item.row)] : [],
  );
}

export const rowsFromAddedFile = splitDiffFromAddedFile;

export interface NoteSpans {
  before?: [number, number];
  after?: [number, number];
}

function covers(row: SplitDiffRow, spans: NoteSpans): boolean {
  const within = (line: number | null, span?: [number, number]) =>
    line !== null && span !== undefined && line >= span[0] && line <= span[1];
  return within(row.leftLine, spans.before) || within(row.rightLine, spans.after);
}

/** Rows as drawn: long unchanged stretches folded, unless a note sits in one. */
export function foldRows(rows: SplitDiffRow[], notes: NoteSpans[], unfolded: boolean): DiffViewItem[] {
  if (unfolded || !rows.some(isChangeRow)) return rows.map((row) => ({ type: "row", row }));
  return collapseUnchangedRows(rows).flatMap((item): DiffViewItem[] =>
    item.type === "collapse" &&
    // A bar takes as much room as the line or two it would hide.
    (item.hidden.length <= 2 || item.hidden.some((row) => notes.some((spans) => covers(row, spans))))
      ? item.hidden.map((row) => ({ type: "row", row }))
      : [item],
  );
}

// ---------------------------------------------------------------------------
// Files

/** Files whose diff nobody reads line by line start folded. */
export function startsFolded(file: ForkChangedFile): boolean {
  return isGenerated(file.path) || file.additions + file.deletions > 1500;
}

export interface TreeRow {
  key: string;
  depth: number;
  name: string;
  /** Null on a folder row. */
  file: ForkChangedFile | null;
  /** Folder rows: its path, and how many files it holds. */
  dir: string;
  count: number;
}

interface TreeNode {
  dirs: Map<string, TreeNode>;
  files: ForkChangedFile[];
}

/** Files as an indented tree; a chain of single folders takes one row. */
export function treeRows(files: ForkChangedFile[], closed: ReadonlySet<string>): TreeRow[] {
  const root: TreeNode = { dirs: new Map(), files: [] };
  for (const file of files) {
    let node = root;
    for (const part of file.path.split("/").slice(0, -1)) {
      let next = node.dirs.get(part);
      if (!next) node.dirs.set(part, (next = { dirs: new Map(), files: [] }));
      node = next;
    }
    node.files.push(file);
  }
  const count = (node: TreeNode): number =>
    node.files.length + [...node.dirs.values()].reduce((sum, child) => sum + count(child), 0);

  const rows: TreeRow[] = [];
  const walk = (node: TreeNode, parent: string, depth: number) => {
    for (const [first, child] of [...node.dirs].sort(([a], [b]) => a.localeCompare(b))) {
      let name = first;
      let current = child;
      while (current.files.length === 0 && current.dirs.size === 1) {
        const [[nextName, nextNode]] = [...current.dirs] as [[string, TreeNode]];
        name += `/${nextName}`;
        current = nextNode;
      }
      const dir = parent ? `${parent}/${name}` : name;
      rows.push({ key: `${dir}/`, depth, name, file: null, dir, count: count(current) });
      if (!closed.has(dir)) walk(current, dir, depth + 1);
    }
    for (const file of [...node.files].sort((a, b) => a.path.localeCompare(b.path))) {
      rows.push({ key: file.path, depth, name: file.path.split("/").at(-1)!, file, dir: parent, count: 1 });
    }
  };
  walk(root, "", 0);
  return rows;
}

/** Files in the order the tree shows them, so the page scrolls like the list. */
export function treeOrder(files: ForkChangedFile[]): ForkChangedFile[] {
  return treeRows(files, new Set()).flatMap((row) => (row.file ? [row.file] : []));
}

const TEST = /(^|\/)(__tests__|tests?|e2e)\/|\.(test|spec)\.|[_-]test\.\w+$|(^|\/)test_[^/]+$/i;
const SUPPORTING = /(^|\/)(docs?|fixtures|locales)\/|\.stories\.|\.(md|mdx)$/i;

export const isTest = (path: string): boolean => TEST.test(path);
export const isSupporting = (path: string): boolean => isTest(path) || SUPPORTING.test(path);

/** The files that say most about a change: code first, the largest first. */
export function leadFiles(files: ForkChangedFile[], limit: number): ForkChangedFile[] {
  const weight = (file: ForkChangedFile) => file.additions + file.deletions;
  const rank = (file: ForkChangedFile) => (isGenerated(file.path) ? 2 : isSupporting(file.path) ? 1 : 0);
  return [...files].sort((a, b) => rank(a) - rank(b) || weight(b) - weight(a)).slice(0, limit);
}

export const isRead = (file: ForkChangedFile, viewed: Record<string, string>) => viewed[file.path] === file.signature;

export function countRead(files: ForkChangedFile[], viewed: Record<string, string>): number {
  return files.filter((file) => isRead(file, viewed)).length;
}

export function splitPath(path: string): { dir: string; name: string } {
  const at = path.lastIndexOf("/") + 1;
  return { dir: path.slice(0, at), name: path.slice(at) };
}

// ---------------------------------------------------------------------------
// Notes

export interface ReviewNote extends NoteSpans {
  id: string;
  path: string;
  /** The code the note was written on. */
  quote: string;
  body: string;
  /** What was being compared, in words. */
  comparison: string;
  createdAt: number;
}

export function describeScope(scope: ForkReviewScope, t: WorkbenchT): string {
  if (scope.kind === "commit") return t(($) => $.scope.what.commit, { sha: scope.sha.slice(0, 9) });
  if (scope.kind === "range") return `${scope.base.slice(0, 9)} ← ${scope.head.slice(0, 9)}`;
  if (scope.kind === "working") {
    return t(($) => $.scope.what[scope.area]);
  }
  return `${scope.base} ← ${scope.head === FORK_WORKTREE_HEAD ? t(($) => $.scope.what.working_copy) : scope.head}`;
}

/**
 * Where a note belongs in the current diff. Code moves under a review while an
 * agent works on it: a note follows its lines, and is null once they are gone.
 */
export function placeNote(rows: SplitDiffRow[], note: Pick<ReviewNote, "before" | "after" | "quote">): NoteSpans | null {
  const text = (side: "before" | "after", line: number): string | undefined => {
    const row = rows.find((candidate) => (side === "before" ? candidate.leftLine : candidate.rightLine) === line);
    return side === "before" ? row?.left.text : row?.right.text;
  };
  const read = (side: "before" | "after", [from, to]: [number, number]) =>
    Array.from({ length: to - from + 1 }, (_, i) => text(side, from + i)).join("\n");

  // A note over both sides is drawn where it was written or not at all.
  if (note.before && note.after) {
    const lines = new Set(note.quote.split("\n"));
    const intact = [...read("before", note.before).split("\n"), ...read("after", note.after).split("\n")];
    return intact.every((line) => lines.has(line)) ? { before: note.before, after: note.after } : null;
  }
  const side = note.after ? "after" : "before";
  const span = note.after ?? note.before;
  if (!span) return null;
  if (read(side, span) === note.quote) return { [side]: span };

  const numbered = rows.flatMap((row) => {
    const line = side === "before" ? row.leftLine : row.rightLine;
    return line === null ? [] : [{ line, text: side === "before" ? row.left.text : row.right.text }];
  });
  const quote = note.quote.split("\n");
  const starts = numbered.flatMap(({ line }, at) =>
    quote.every((wanted, i) => numbered[at + i]?.text === wanted) ? [line] : [],
  );
  if (starts.length === 0 || !note.quote.trim()) return null;
  const nearest = starts.reduce((best, line) =>
    Math.abs(line - span[0]) < Math.abs(best - span[0]) ? line : best,
  );
  return { [side]: [nearest, nearest + quote.length - 1] };
}

export function noteLines(note: NoteSpans, t: WorkbenchT): string {
  const span = note.after ?? note.before;
  if (!span) return "";
  const lines = span[0] === span[1] ? `${span[0]}` : `${span[0]}-${span[1]}`;
  return note.after ? lines : t(($) => $.notes.removed_lines, { lines });
}

/** A fence longer than any run of backticks inside the code. */
function fence(code: string): string {
  const longest = Math.max(0, ...[...code.matchAll(/`+/g)].map((run) => run[0].length));
  return "`".repeat(Math.max(3, longest + 1));
}

export function notesToMarkdown(notes: ReviewNote[], title: string, t: WorkbenchT): string {
  const byPath = Map.groupBy(notes, (note) => note.path);
  const sections = [...byPath].map(([path, items]) =>
    [...items]
      .sort((a, b) => (a.after ?? a.before ?? [0])[0]! - (b.after ?? b.before ?? [0])[0]!)
      .map((note) => {
        const mark = fence(note.quote);
        return `**\`${path}:${noteLines(note, t)}\`**\n\n${mark}\n${note.quote}\n${mark}\n\n${note.body}`;
      })
      .join("\n\n"),
  );
  const comparisons = [...new Set(notes.map((note) => note.comparison))].join(", ");
  return `### ${title}\n\n${t(($) => $.scope.compared, { what: comparisons })}\n\n${sections.join("\n\n---\n\n")}\n`;
}
