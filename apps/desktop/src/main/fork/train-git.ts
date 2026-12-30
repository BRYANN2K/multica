// What the train does in git. Nothing is checked out: merges are made straight
// in the object store, under references of the train's own, so no folder of a
// person or of an agent ever moves.

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitLine, runGit, safeRef } from "./git";

const NETWORK = { timeoutMs: 120_000 };
const NO_FETCH_TRACE = ["--quiet", "--no-tags", "--no-write-fetch-head", "--no-auto-gc"];
const baseRef = (target: string) => `refs/multica/train/base/${target}`;
const headRef = (number: number) => `refs/multica/train/head/${number}`;

export interface TrainBranch {
  number: number;
  branch: string;
}

/** Bring the target and the branches here. Null for a branch that is gone. */
export async function fetchTrain(root: string, target: string, branches: TrainBranch[]): Promise<{ base: string; heads: Map<number, string | null> }> {
  const wanted = [target, ...branches.map(({ branch }) => branch)].map((name) => `refs/heads/${safeRef(name)}`);
  const listed = await runGit(root, ["ls-remote", "origin", ...wanted], NETWORK);
  const there = new Set(listed.split("\n").map((line) => line.split("\t")[1]));
  const present = branches.filter(({ branch }) => there.has(`refs/heads/${branch}`));
  await runGit(
    root,
    [
      "fetch",
      ...NO_FETCH_TRACE,
      "origin",
      `+refs/heads/${target}:${baseRef(target)}`,
      ...present.map(({ branch, number }) => `+refs/heads/${branch}:${headRef(number)}`),
    ],
    NETWORK,
  );
  const base = await gitLine(root, ["rev-parse", "--verify", "--quiet", baseRef(target)]);
  if (!base) throw new Error(`${target} could not be read`);
  const heads = new Map<number, string | null>(branches.map(({ number }) => [number, null]));
  for (const { number } of present) heads.set(number, await gitLine(root, ["rev-parse", "--verify", "--quiet", headRef(number)]));
  return { base, heads };
}

/** Whether `commit` is part of `of`'s history. An unknown commit is not. */
export async function isIn(root: string, commit: string, of: string): Promise<boolean> {
  return runGit(root, ["merge-base", "--is-ancestor", commit, of]).then(
    () => true,
    () => false,
  );
}

interface Section {
  title: string | null;
  entries: string[];
}

const isTitle = (line: string) => /^#{1,6}\s/.test(line);
/** A line that goes on with the entry above it. */
const goesOn = (line: string) => /^\s+\S/.test(line);

function sectionsOf(lines: string[]): Section[] {
  const sections: Section[] = [{ title: null, entries: [] }];
  for (const line of lines) {
    const { entries } = sections.at(-1)!;
    if (isTitle(line)) sections.push({ title: line, entries: [] });
    else if (goesOn(line) && entries.length > 0) entries[entries.length - 1] += `\n${line}`;
    else entries.push(line);
  }
  return sections;
}

const linesOf = (sections: Section[]) =>
  sections.flatMap(({ title, entries }) => [...(title === null ? [] : [title]), ...entries]).flatMap((entry) => entry.split("\n"));

/** Both sides of a stretch, each entry once, each under its own title. */
function joinSides(ours: string[], theirs: string[]): string[] {
  const kept = sectionsOf(ours);
  for (const section of sectionsOf(theirs)) {
    const same = kept.find(({ title }) => title === section.title);
    if (!same) {
      kept.push(section);
      continue;
    }
    const added = section.entries.filter((entry) => entry.trim() !== "" && !same.entries.includes(entry));
    if (added.length === 0) continue;
    // The blank lines that close a section stay at its end.
    const end = same.entries.findLastIndex((entry) => entry.trim() !== "") + 1;
    same.entries.splice(end, 0, ...added);
  }
  return linesOf(kept);
}

const MARK = 40;
const [OURS, MIDDLE, THEIRS] = ["<", "=", ">"].map((sign) => sign.repeat(MARK)) as [string, string, string];

/** The text of a merge that stopped, with both sides kept wherever it did. */
export function joinText(merged: string): string {
  const out: string[] = [];
  let ours: string[] | null = null;
  let theirs: string[] | null = null;
  for (const line of merged.split("\n")) {
    if (line.startsWith(OURS)) ours = [];
    else if (ours && !theirs && line === MIDDLE) theirs = [];
    else if (ours && theirs && line.startsWith(THEIRS)) {
      out.push(...joinSides(ours, theirs));
      ours = theirs = null;
    } else (theirs ?? ours ?? out).push(line);
  }
  return out.join("\n");
}

interface Stage {
  mode: string;
  oid: string;
}

/** Join one file both sides changed. Null when one of them deleted it, or it is not a plain text. */
async function joinFile(root: string, folder: string, stages: Map<string, Stage>): Promise<Stage | null> {
  const [base, ours, theirs] = ["1", "2", "3"].map((stage) => stages.get(stage));
  if (!ours || !theirs || ours.mode !== theirs.mode || !ours.mode.startsWith("100")) return null;
  // What is already on the target comes first, then what the branch adds.
  const sides = [theirs, base, ours];
  const paths = ["target", "base", "branch"].map((name) => join(folder, name));
  for (const [i, side] of sides.entries()) await writeFile(paths[i]!, side ? await runGit(root, ["cat-file", "blob", side.oid]) : "");
  try {
    // It answers with the number of stretches it stopped on.
    const okCodes = Array.from({ length: 127 }, (_, i) => i + 1);
    const merged = await runGit(root, ["-c", "merge.conflictStyle=merge", "merge-file", "-p", `--marker-size=${MARK}`, ...paths], { okCodes });
    const oid = (await runGit(root, ["hash-object", "-w", "--stdin"], { input: joinText(merged) })).trim();
    return { mode: ours.mode, oid };
  } catch {
    return null;
  }
}

export type Merge = { ok: true; commit: string; joined: string[] } | { ok: false; files: string[] };

/**
 * `head` with `into` taken in, as a commit that only adds to `head`: pushing it
 * never needs force. `joinable` names the files where both sides are kept.
 */
export async function mergeInto(root: string, head: string, into: string, joinable: readonly string[], message: string): Promise<Merge> {
  if (await isIn(root, into, head)) return { ok: true, commit: head, joined: [] };
  const out = await runGit(root, ["merge-tree", "--write-tree", "--no-messages", "-z", head, into], { okCodes: [1] });
  const [tree = "", ...rows] = out.split("\0").filter(Boolean);
  const stuck = new Map<string, Map<string, Stage>>();
  for (const row of rows) {
    const found = /^(\d+) ([0-9a-f]+) ([123])\t([\s\S]+)$/.exec(row);
    if (!found) continue;
    const [, mode, oid, stage, path] = found as unknown as [string, string, string, string, string];
    const stages = stuck.get(path) ?? new Map<string, Stage>();
    stuck.set(path, stages.set(stage, { mode, oid }));
  }
  let result = tree;
  if (stuck.size > 0) {
    const real = [...stuck.keys()].filter((path) => !joinable.includes(path));
    if (real.length > 0) return { ok: false, files: real };
    const folder = await mkdtemp(join(tmpdir(), "multica-train-"));
    try {
      const env = { GIT_INDEX_FILE: join(folder, "index") };
      await runGit(root, ["read-tree", tree], { env });
      for (const [path, stages] of stuck) {
        const joined = await joinFile(root, folder, stages);
        if (!joined) return { ok: false, files: [path] };
        await runGit(root, ["update-index", "--add", "--cacheinfo", `${joined.mode},${joined.oid},${path}`], { env });
      }
      result = (await runGit(root, ["write-tree"], { env })).trim();
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }
  const commit = (await runGit(root, ["commit-tree", result, "-p", head, "-p", into, "-m", message])).trim();
  return { ok: true, commit, joined: [...stuck.keys()] };
}

/** What `into` is once `commit` is squashed on it. */
export async function squashOnto(root: string, commit: string, into: string): Promise<string> {
  return (await runGit(root, ["commit-tree", `${commit}^{tree}`, "-p", into, "-m", "try"])).trim();
}

export async function isHere(root: string, commit: string): Promise<boolean> {
  return (await gitLine(root, ["rev-parse", "--verify", "--quiet", `${commit}^{commit}`])) !== null;
}

/**
 * Send every branch at once, or none. Without force: GitHub refuses when a
 * branch holds a commit the train has not seen. Tells whether it went through.
 */
export async function pushAll(root: string, branches: { branch: string; commit: string }[]): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await runGit(
      root,
      ["push", "--atomic", "--quiet", "origin", ...branches.map(({ branch, commit }) => `${commit}:refs/heads/${safeRef(branch)}`)],
      NETWORK,
    );
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

export async function readFileAt(root: string, commit: string, path: string): Promise<string | null> {
  return runGit(root, ["show", `${commit}:${path}`]).catch(() => null);
}

