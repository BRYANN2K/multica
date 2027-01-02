"use client";

/** The drawing of a starting point or an audit area, in its color. */

import { paletteColor } from "@multica/core/appearance";
import { CircleDot } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { stepIcon } from "./step-icons";

export function StartingGlyph({ point, className }: { point: { icon?: string; color?: string }; className?: string }) {
  const Icon = stepIcon(point.icon) ?? CircleDot;
  return <Icon aria-hidden className={cn("size-3.5 shrink-0 text-brand", className)} style={point.color ? { color: paletteColor(point.color) } : undefined} />;
}
