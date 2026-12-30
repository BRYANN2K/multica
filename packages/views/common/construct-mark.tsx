"use client";

import { memo, useMemo } from "react";
import { cn } from "@multica/ui/lib/utils";
import { CONSTRUCT_POINTS, constructShape } from "./construct-shape";

const BARS = 12;
const WIDTH = 24;
const HEIGHT = 14;

/** The outline of a model's body in the size of a line of text. `awake` is the share in full color, 0 to 1. */
export const ConstructMark = memo(function ConstructMark({ model, awake = 1, className }: { model: string; awake?: number; className?: string }) {
  const [on, off] = useMemo(() => {
    const { points } = constructShape(model);
    const each = CONSTRUCT_POINTS / BARS;
    const sizes = Array.from({ length: BARS }, (_, bar) => {
      let sum = 0;
      for (let i = Math.floor(bar * each); i < Math.floor((bar + 1) * each); i++) sum += Math.abs(points[i * 3 + 1]!);
      return sum / each;
    });
    // Drawn from its lowest to its highest: small as it is, two of them still differ.
    const low = Math.min(...sizes);
    const range = Math.max(...sizes) - low || 1;
    const paths = ["", ""];
    sizes.forEach((size, bar) => {
      const half = 1 + ((size - low) / range) * (HEIGHT / 2 - 2);
      paths[(bar + 0.5) / BARS < awake ? 0 : 1] += `M${bar * 2 + 1} ${(HEIGHT / 2 - half).toFixed(1)}v${(half * 2).toFixed(1)}`;
    });
    return paths;
  }, [model, awake]);
  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.1}
      strokeLinecap="round"
      className={cn("h-3.5 w-6 shrink-0", className)}
    >
      {off ? <path d={off} opacity={0.3} /> : null}
      {on ? <path d={on} /> : null}
    </svg>
  );
});
