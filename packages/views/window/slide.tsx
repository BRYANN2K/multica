"use client";

/**
 * Rows that slide to their new place when live data reorders them, without the
 * reader losing theirs: the rows in view stay where they were, and only those
 * that moved are seen to move. Rows are marked with `data-slide={id}`.
 */

import { Component, type ReactNode } from "react";
import { UI_EASE_OUT_CSS, UI_MOTION_DURATION } from "@multica/ui/lib/motion";

interface SlideProps {
  /** Changes when the rows are reordered, added or removed. */
  order: string;
  /** What scrolls, and holds the rows. */
  scroller: () => HTMLElement | null;
  /** Reduced motion: the place is still kept, nothing glides. */
  still: boolean;
  children: ReactNode;
}

interface Snapshot {
  tops: Map<string, number>;
  scrollTop: number;
}

const rows = (box: HTMLElement) => box.querySelectorAll<HTMLElement>("[data-slide]");

const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

export class Slide extends Component<SlideProps> {
  override getSnapshotBeforeUpdate(before: SlideProps): Snapshot | null {
    const box = this.props.scroller();
    if (before.order === this.props.order || !box) return null;
    const tops = new Map<string, number>();
    for (const row of rows(box)) tops.set(row.dataset.slide!, row.getBoundingClientRect().top);
    return { tops, scrollTop: box.scrollTop };
  }

  override componentDidUpdate(_: SlideProps, __: unknown, snapshot: Snapshot | null) {
    const box = this.props.scroller();
    if (!snapshot || !box) return;
    const moved: [HTMLElement, number][] = [];
    for (const row of rows(box)) {
      const before = snapshot.tops.get(row.dataset.slide!);
      if (before !== undefined) moved.push([row, row.getBoundingClientRect().top - before]);
    }
    // At the very top what arrives above is meant to be seen.
    let kept = 0;
    if (snapshot.scrollTop > 8 && moved.length > 0) {
      const shift = median(moved.map(([, by]) => by));
      box.scrollTop += shift;
      kept = shift;
    }
    if (this.props.still) return;
    for (const [row, by] of moved) {
      const from = kept - by;
      if (Math.abs(from) < 1) continue;
      row.animate?.([{ translate: `0 ${from}px` }, { translate: "0 0" }], {
        duration: UI_MOTION_DURATION.standard * 1000,
        easing: UI_EASE_OUT_CSS,
      });
    }
  }

  override render() {
    return this.props.children;
  }
}
