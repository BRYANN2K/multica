/**
 * The heap of a step: one small square per task, colored by its state. Above
 * what fits, one square stands for ten, a hundred or a thousand, said in words.
 */

import type { FactoryTaskState } from "@multica/core/types";

/** What needs eyes first comes first. */
export const STATE_ORDER: readonly FactoryTaskState[] = ["failed", "waits", "working", "queued", "idle"];

export interface Heap {
  /** How many tasks one square stands for. */
  unit: number;
  squares: FactoryTaskState[];
  total: number;
}

/** Squares of 6px, 2px apart. */
export const SQUARE = 8;

export const heapCapacity = (width: number, rows: number) => Math.max(1, Math.floor((width + 2) / SQUARE)) * Math.max(1, rows);

export function heapOf(byState: Partial<Record<FactoryTaskState, number>>, capacity: number): Heap {
  const counts = STATE_ORDER.map((state) => Math.max(0, Math.floor(byState[state] ?? 0)));
  const total = counts.reduce((a, b) => a + b, 0);
  let unit = 1;
  // Every state that has a task keeps a square, so no red one disappears in the rounding.
  const size = () => counts.reduce((sum, n) => sum + (n ? Math.max(1, Math.round(n / unit)) : 0), 0);
  while (size() > Math.max(capacity, STATE_ORDER.length)) unit *= 10;
  const squares = STATE_ORDER.flatMap((state, i) => {
    const n = counts[i]!;
    return Array.from({ length: n ? Math.max(1, Math.round(n / unit)) : 0 }, () => state);
  });
  return { unit, squares, total };
}
