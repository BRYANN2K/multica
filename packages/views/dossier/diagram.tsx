"use client";

/**
 * Boxes on rows that turn at their end. An arrow is drawn between two boxes
 * that follow each other; every other link is written in its box and leads to
 * the one it names, so a diagram that is no single path still says all of it.
 */

import { useRef } from "react";
import { diagramPlaces, type DiagramBox } from "@multica/core/dossier";
import { ArrowDown, ArrowLeft, ArrowRight } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useElementWidth } from "../factory/use-width";
import { useT } from "../i18n";

const MOST_COLUMNS = 4;
/** The least a box needs for a word or two, and the room of an arrow beside it. */
const BOX = 148;
const GAP = 26;

/** Before it is measured a row is full, as it is at the usual width of the centre. */
export const columnsFor = (width: number): number =>
  width > 0 ? Math.min(MOST_COLUMNS, Math.max(1, Math.floor((width + GAP) / (BOX + GAP)))) : MOST_COLUMNS;

const ARROWS = {
  right: { Icon: ArrowRight, at: "start-full inset-y-0 w-6.5 rtl:-scale-x-100" },
  left: { Icon: ArrowLeft, at: "end-full inset-y-0 w-6.5 rtl:-scale-x-100" },
  down: { Icon: ArrowDown, at: "top-full inset-x-0 h-6" },
} as const;

export function Diagram({ boxes, title }: { boxes: readonly DiagramBox[]; title: string }) {
  const { t } = useT("dossier");
  const [ref, width] = useElementWidth();
  const items = useRef<(HTMLLIElement | null)[]>([]);
  const columns = Math.min(columnsFor(width), Math.max(1, boxes.length));
  const places = diagramPlaces(boxes.length, columns);
  const go = (index: number) => {
    const item = items.current[index];
    item?.focus({ preventScroll: true });
    item?.scrollIntoView?.({ block: "nearest" });
  };
  return (
    <div ref={ref} className="min-w-0">
      <ol aria-label={title} className="grid gap-x-6.5 gap-y-6" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {boxes.map((box, i) => {
          const at = places[i]!;
          const next = places[i + 1];
          const drawn = !!next && box.to.includes(i + 1);
          const arrow = drawn ? ARROWS[next.row > at.row ? "down" : next.column > at.column ? "right" : "left"] : null;
          // Several links, or one that goes elsewhere, are read in one place.
          const written = box.to.some((to) => to !== i + 1) ? box.to : [];
          return (
            <li
              key={i}
              ref={(node) => {
                items.current[i] = node;
              }}
              tabIndex={-1}
              data-state={box.state ?? undefined}
              style={{ gridRow: at.row + 1, gridColumn: at.column + 1 }}
              className={cn(
                "relative flex min-w-0 flex-col rounded-lg border bg-muted/40 px-3 py-2 outline-none focus:ring-2 focus:ring-ring",
                box.state === "create" && "border-dashed border-brand bg-brand/10",
                box.state === "change" && "border-brand/60",
              )}
            >
              <span dir="auto" className="text-label font-semibold break-words">{box.title}</span>
              {box.note && <span dir="auto" className="text-caption break-words text-muted-foreground">{box.note}</span>}
              {box.state && <span className="sr-only">{t(($) => $.part[box.state!])}</span>}
              {drawn && written.length === 0 && <span className="sr-only">{t(($) => $.part.leads, { names: boxes[i + 1]!.title })}</span>}
              {written.length > 0 && (
                <span className="mt-1 flex min-w-0 flex-wrap gap-x-2 text-caption">
                  {written.map((to) => (
                    <button
                      key={to}
                      type="button"
                      aria-label={t(($) => $.part.go_to, { name: boxes[to]!.title })}
                      onClick={() => go(to)}
                      className="max-w-full min-w-0 rounded-xs text-start break-words text-brand hover:underline"
                    >
                      <ArrowRight aria-hidden className="me-0.5 inline size-3 align-[-0.1em] rtl:-scale-x-100" />
                      <bdi>{boxes[to]!.title}</bdi>
                    </button>
                  ))}
                </span>
              )}
              {arrow && (
                <span aria-hidden data-slot="diagram-arrow" className={cn("pointer-events-none absolute flex items-center justify-center text-muted-foreground", arrow.at)}>
                  <arrow.Icon className="size-3.5" />
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
