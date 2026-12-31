"use client";

import type { FactoryTaskState } from "@multica/core/types";
import { useT } from "../i18n";
import { heapOf, SQUARE } from "./heap";

const FILL: Record<FactoryTaskState, string> = {
  failed: "var(--destructive)",
  waits: "var(--warning)",
  working: "var(--info)",
  queued: "color-mix(in oklab, var(--muted-foreground) 70%, transparent)",
  idle: "color-mix(in oklab, var(--muted-foreground) 32%, transparent)",
};

export const stateFill = (state: FactoryTaskState, hue?: number) =>
  state === "working" && hue !== undefined ? `oklch(0.68 0.14 ${hue})` : FILL[state];

const PER_WIDTH = 56;

/** One square per task, or per ten or a hundred of them, said in words. */
export function HeapView({
  byState,
  width,
  rows,
  hue,
}: {
  byState: Partial<Record<FactoryTaskState, number>>;
  width: number;
  rows: number;
  /** Color of the agent that works here. */
  hue?: number;
}) {
  const { t } = useT("factory");
  const perRow = Math.max(1, Math.floor((width + 2) / SQUARE));
  let heap = heapOf(byState, perRow * Math.max(1, rows));
  if (heap.total === 0) return null;
  // A square that stands for many says so next to the heap, which gives up some room for it.
  let columns = perRow;
  const named = heap.unit > 1 && width - PER_WIDTH >= 5 * SQUARE;
  if (named) {
    columns = Math.max(1, Math.floor((width - PER_WIDTH + 2) / SQUARE));
    heap = heapOf(byState, columns * Math.max(1, rows));
  }
  const used = Math.ceil(heap.squares.length / columns);
  const words = (["failed", "waits", "working", "queued", "idle"] as const)
    .filter((state) => byState[state])
    .map((state) => `${t(($) => $.state[state])} ${byState[state]}`)
    .join(", ");
  return (
    <span className="flex min-w-0 items-center gap-2" title={heap.unit > 1 ? t(($) => $.map.heap_unit, { count: heap.unit }) : words}>
      <svg
        role="img"
        aria-label={heap.unit > 1 ? `${words}. ${t(($) => $.map.heap_unit, { count: heap.unit })}` : words}
        width={Math.min(columns, heap.squares.length) * SQUARE - 2}
        height={used * SQUARE - 2}
        className="shrink-0"
      >
        {heap.squares.map((state, i) => (
          <rect key={i} x={(i % columns) * SQUARE} y={Math.floor(i / columns) * SQUARE} width={6} height={6} rx={1} fill={stateFill(state, hue)} />
        ))}
      </svg>
      {named && (
        <span aria-hidden className="shrink-0 text-micro whitespace-nowrap text-muted-foreground">
          {t(($) => $.map.heap_per, { count: heap.unit })}
        </span>
      )}
    </span>
  );
}
