"use client";

import { useMotionValue } from "motion/react";
import { ConstructCanvas } from "./construct-canvas";
import { STAGE_INSET } from "./effort-slider";

/** A model on stage with no effort to set: all of it is awake. */
export function StillConstruct({ model, className }: { model: string; className?: string }) {
  const position = useMotionValue(1);
  const swell = useMotionValue(0);
  const wave = useMotionValue(-1);
  return <ConstructCanvas model={model} position={position} swell={swell} wave={wave} lit inset={STAGE_INSET} className={className} />;
}
