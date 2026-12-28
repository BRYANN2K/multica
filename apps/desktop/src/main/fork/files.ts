// Read-only file listing and reading for the Files panel and the file viewer.

import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { ForkDirEntry, ForkFileReadResult } from "../../shared/fork-workbench";
import {
  containedPath,
  defaultBrowseRef,
  imageDataUrl,
  isBareRepo,
  isBinary,
  listTrackedFiles,
  runGit,
  runGitBuffer,
  safeRef,
} from "./git";

const MAX_READ_BYTES = 2 * 1024 * 1024;
const MAX_SEARCH_RESULTS = 200;

/** Folders that are never worth opening from a file tree. */
const HIDDEN_NAMES = new Set([".git", ".DS_Store", "node_modules", "__pycache__", ".venv", ".turbo"]);

/** The ref to read from. Null reads a checkout from disk, its normal state. */
async function browseRef(root: string, ref?: string): Promise<string | null> {
  if (ref) return safeRef(ref);
  return (await isBareRepo(root)) ? defaultBrowseRef(root) : null;
}

function byKindThenName(a: ForkDirEntry, b: ForkDirEntry): number {
  if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
  return a.name.localeCompare(b.name, undefined, { numeric: true });
}

export async function listDirectory(projectRoot: string, relPath = "", ref?: string): Promise<ForkDirEntry[]> {
  const root = await realpath(resolve(projectRoot));
  const treeRef = await browseRef(root, ref);
  const parent = relPath.replace(/^\/+|\/+$/g, "");
  const child = (name: string) => (parent ? `${parent}/${name}` : name);

  if (treeRef) {
    const out = await runGit(root, ["ls-tree", "-l", "-z", `${treeRef}:${parent}`]);
    return out
      .split("\0")
      .map((row): ForkDirEntry | null => {
        const tab = row.indexOf("\t");
        if (tab < 0) return null;
        const [, type, , size] = row.slice(0, tab).split(/\s+/);
        const name = row.slice(tab + 1);
        if (HIDDEN_NAMES.has(name)) return null;
        return {
          name,
          relativePath: child(name),
          kind: type === "tree" ? "dir" : "file",
          size: Number(size) || 0,
        };
      })
      .filter((entry): entry is ForkDirEntry => entry !== null)
      .sort(byKindThenName);
  }

  const dir = await containedPath(root, parent);
  const entries = await Promise.all(
    (await readdir(dir, { withFileTypes: true }))
      .filter((entry) => !HIDDEN_NAMES.has(entry.name))
      .map(async (entry): Promise<ForkDirEntry | null> => {
        try {
          // `stat` follows a symlink, so a linked folder opens like a folder.
          const info = await stat(join(dir, entry.name));
          if (!info.isDirectory() && !info.isFile()) return null;
          return {
            name: entry.name,
            relativePath: child(entry.name),
            kind: info.isDirectory() ? "dir" : "file",
            size: info.isFile() ? info.size : 0,
          };
        } catch {
          return null;
        }
      }),
  );
  return entries.filter((entry): entry is ForkDirEntry => entry !== null).sort(byKindThenName);
}

/**
 * Score a path against a query typed the way people type file names: letters
 * in order, not necessarily adjacent. Higher is better, null is no match.
 */
export function scorePath(path: string, query: string): number | null {
  const text = path.toLowerCase();
  const needle = query.toLowerCase().replace(/\s+/g, "");
  if (!needle) return 0;
  const nameAt = text.lastIndexOf("/") + 1;
  const inName = text.indexOf(needle, nameAt);
  if (inName >= 0) {
    const whole = inName === nameAt ? 200 : 0;
    return 1000 + whole - (text.length - needle.length) * 0.5;
  }
  const inPath = text.indexOf(needle);
  if (inPath >= 0) return 600 - text.length * 0.5;
  let score = 0;
  let at = -1;
  for (const letter of needle) {
    const next = text.indexOf(letter, at + 1);
    if (next < 0) return null;
    const boundary = next === 0 || /[/._\- ]/.test(text[next - 1]!);
    score += next === at + 1 ? 8 : boundary ? 6 : 0;
    at = next;
  }
  // Scattered letters match almost any long path; ask for some structure.
  return score >= needle.length * 4 ? score - text.length * 0.1 : null;
}

async function candidatePaths(root: string, ref?: string): Promise<string[]> {
  const treeRef = await browseRef(root, ref);
  try {
    return await listTrackedFiles(root, treeRef);
  } catch {
    // Not a repository: walk a bounded part of the folder.
    const found: string[] = [];
    const queue = [""];
    while (queue.length > 0 && found.length < 20_000) {
      const entries = await listDirectory(root, queue.shift()!).catch(() => []);
      for (const entry of entries) (entry.kind === "dir" ? queue : found).push(entry.relativePath);
    }
    return found;
  }
}

export async function searchFiles(projectRoot: string, query: string, ref?: string): Promise<string[]> {
  if (!query.trim()) return [];
  const root = await realpath(resolve(projectRoot));
  return (await candidatePaths(root, ref))
    .map((path) => ({ path, score: scorePath(path, query) }))
    .filter((hit): hit is { path: string; score: number } => hit.score !== null)
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, MAX_SEARCH_RESULTS)
    .map((hit) => hit.path);
}

export async function readProjectFile(
  projectRoot: string,
  relPath: string,
  ref?: string,
): Promise<ForkFileReadResult> {
  const empty = { relativePath: relPath, fullPath: "", size: 0, lineCount: 0, content: "" };
  try {
    const root = await realpath(resolve(projectRoot));
    const treeRef = await browseRef(root, ref);
    let fullPath = "";
    let raw: Buffer;
    if (treeRef) {
      raw = await runGitBuffer(root, ["cat-file", "blob", `${treeRef}:${relPath}`]);
    } else {
      fullPath = await containedPath(root, relPath);
      const info = await stat(fullPath);
      if (!info.isFile()) return { ...empty, ok: false, error: "Not a regular file" };
      if (info.size > 200 * 1024 * 1024) {
        return { ...empty, ok: true, fullPath, size: info.size, binary: true };
      }
      raw = await readFile(fullPath);
    }
    const base = { ok: true, relativePath: relPath, fullPath, size: raw.length };
    const image = imageDataUrl(relPath, raw);
    if (isBinary(raw)) {
      return { ...base, binary: true, imageDataUrl: image ?? undefined, lineCount: 0, content: "" };
    }
    const content = raw.subarray(0, MAX_READ_BYTES).toString("utf-8");
    return {
      ...base,
      binary: false,
      imageDataUrl: image ?? undefined,
      truncated: raw.length > MAX_READ_BYTES,
      lineCount: content ? content.split("\n").length - (content.endsWith("\n") ? 1 : 0) : 0,
      content,
    };
  } catch (err) {
    return { ...empty, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
