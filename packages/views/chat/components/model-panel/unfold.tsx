"use client";

import type { ReactNode } from "react";
import { motion, useIsPresent } from "motion/react";
import { useReducedMotion } from "@multica/core/appearance";
import { UI_EASE_IN, UI_EASE_OUT, UI_MOTION_DURATION } from "@multica/ui/lib/motion";

/** The panel opening inside the box. The box holds its place in the flow meanwhile. */
export function Unfold({ id, children }: { id: string; children: ReactNode }) {
  const present = useIsPresent();
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
      id={id}
      inert={!present}
      initial={reduceMotion ? false : { height: 0, opacity: 0, overflow: "hidden" }}
      animate={{
        height: "auto",
        opacity: 1,
        transition: { duration: reduceMotion ? 0 : UI_MOTION_DURATION.standard, ease: UI_EASE_OUT },
        transitionEnd: { overflow: "visible" },
      }}
      exit={{
        height: 0,
        opacity: 0,
        overflow: "hidden",
        transition: { duration: reduceMotion ? 0 : UI_MOTION_DURATION.fast, ease: UI_EASE_IN },
      }}
      className="flex min-h-0 flex-col"
    >
      {children}
    </motion.div>
  );
}
