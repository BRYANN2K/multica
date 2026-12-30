"use client";

import { memo, useEffect, useRef } from "react";
import { cn } from "@multica/ui/lib/utils";
import { SOUL_POINTS, soulShape } from "./soul-shape";

/** What the agent is doing, as far as the app knows. */
export type SoulActivity =
  | "rest"
  | "waiting"
  | "thinking"
  | "writing"
  | "reading"
  | "searching"
  | "running"
  | "editing"
  | "browsing"
  | "done"
  | "failed";

export interface SoulOrbProps {
  /** From `soulNameOf`: it alone makes the body. */
  name: string;
  /** Where the effort stands, 0 to 1. Null when the model has no levels. */
  effort: number | null;
  activity?: SoulActivity;
  /** Goes up by one with each real event of the run. Each one sends a wave through the body. */
  beat?: number;
  /** In pixels. */
  size: number;
  /** Answers the pointer: looks at it, turns under the hand. */
  interactive?: boolean;
  className?: string;
}

/** An agent as a body of light made from its name. Its size and color follow the effort. */
export const SoulOrb = memo(function SoulOrb({ name, size, className }: SoulOrbProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const scale = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = canvas.height = Math.round(size * scale);
    context.fillStyle = getComputedStyle(canvas).color;
    const points = soulShape(name);
    const middle = canvas.width / 2;
    const dot = Math.max(0.6, canvas.width / 120);
    for (let i = 0; i < SOUL_POINTS; i++) {
      context.globalAlpha = 0.15 + 0.3 * Math.max(0, points[i * 3 + 2]!);
      context.fillRect(middle + points[i * 3]! * middle * 0.72, middle - points[i * 3 + 1]! * middle * 0.72, dot, dot);
    }
  }, [name, size]);
  return <canvas ref={ref} aria-hidden style={{ width: size, height: size }} className={cn("shrink-0 text-foreground", className)} />;
});
