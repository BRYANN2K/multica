// Which open pull request to read first, where several change the same files.

import type { OpenPullFiles } from "./open-pulls";

/** A pull request that waits to be read, `repo` being `owner/name`. */
export interface WaitingRead {
  repo: string;
  number: number;
}

export type ReadingNote =
  /** Shares files with others, and goes before all of them. */
  | { kind: "first"; files: number; numbers: number[] }
  /** Shares files with others, and these go before it. */
  | { kind: "after"; files: number; numbers: number[] }
  /** Holds the commits of these. */
  | { kind: "built"; numbers: number[] };

interface Known<T> {
  item: T;
  number: number;
  files: ReadonlySet<string>;
  builtOn: readonly number[];
}

const shared = <T>(a: Known<T>, others: readonly Known<T>[]) => [...a.files].filter((path) => others.some((b) => b.files.has(path))).length;

/** Those that share files, directly or through another one. */
function groupsOf<T>(known: readonly Known<T>[]): Known<T>[][] {
  const left = new Set(known);
  const groups: Known<T>[][] = [];
  for (const start of known) {
    if (!left.delete(start)) continue;
    const group = [start];
    for (const one of group) for (const other of left) if (shared(one, [other]) > 0 && left.delete(other)) group.push(other);
    if (group.length > 1) groups.push(group);
  }
  return groups;
}

/** What others are built on first, then the fewest files, then the order they had. */
function inOrder<T>(group: readonly Known<T>[]): Known<T>[] {
  const left = [...group].sort((a, b) => a.files.size - b.files.size || group.indexOf(a) - group.indexOf(b));
  const done: Known<T>[] = [];
  while (left.length > 0) {
    const free = left.findIndex((one) => !left.some((other) => other !== one && one.builtOn.includes(other.number)));
    // Two built on each other are the same code: any order will do.
    done.push(...left.splice(Math.max(free, 0), 1));
  }
  return done;
}

/**
 * Puts the ones that share files in order, in the places they already had, so
 * that everything else stays where it was. One whose files are not known keeps
 * its place, and nothing is said about it.
 */
export function readingOrder<T>(
  items: readonly T[],
  pullOf: (item: T) => WaitingRead | null,
  read: ReadonlyMap<string, readonly OpenPullFiles[]>,
): { items: T[]; notes: Map<T, ReadingNote> } {
  const byRepo = new Map<string, Known<T>[]>();
  for (const item of items) {
    const pull = pullOf(item);
    const found = pull && read.get(pull.repo)?.find(({ number }) => number === pull.number);
    if (!pull || !found) continue;
    const list = byRepo.get(pull.repo) ?? [];
    // Two cards may carry the same pull request: it shares nothing with itself.
    if (list.some(({ number }) => number === pull.number)) continue;
    byRepo.set(pull.repo, [...list, { item, number: pull.number, files: new Set(found.files), builtOn: found.builtOn }]);
  }

  const next = [...items];
  const notes = new Map<T, ReadingNote>();
  for (const group of [...byRepo.values()].flatMap(groupsOf)) {
    const places = group.map(({ item }) => items.indexOf(item)).sort((a, b) => a - b);
    const ordered = inOrder(group);
    ordered.forEach((one, i) => {
      next[places[i]!] = one.item;
      const near = (others: readonly Known<T>[]) => others.filter((other) => shared(one, [other]) > 0);
      const before = near(ordered.slice(0, i));
      const under = before.filter(({ number }) => one.builtOn.includes(number));
      const others = before.length > 0 ? before : near(ordered.slice(i + 1));
      const numbers = (list: readonly Known<T>[]) => list.map(({ number }) => number);
      notes.set(
        one.item,
        under.length > 0 ? { kind: "built", numbers: numbers(under) } : { kind: before.length > 0 ? "after" : "first", files: shared(one, others), numbers: numbers(others) },
      );
    });
  }
  return { items: next, notes };
}
