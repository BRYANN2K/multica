"use client";

import { useEffect } from "react";
import type { FirstSceneProps } from "../scene-props";

/** The place behind the first message. */
export function FirstScene({ leaving, onArrived, className }: FirstSceneProps) {
  useEffect(() => {
    if (leaving) onArrived();
  }, [leaving, onArrived]);
  return <div aria-hidden className={className} />;
}
