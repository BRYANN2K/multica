"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { usePlaceStore, type PlacePhase } from "@multica/core/window";

/** False while the stage is kept mounted out of sight, behind another tab. */
export function useShown(stageRef: RefObject<HTMLDivElement | null>): boolean {
  const [shown, setShown] = useState(true);
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof IntersectionObserver === "undefined") return;
    const sights = new IntersectionObserver((entries) => setShown(entries.at(-1)?.isIntersecting ?? true));
    sights.observe(stage);
    return () => sights.disconnect();
  }, [stageRef]);
  return shown;
}

/** Tells the frame how far the first message has taken the window. Only who spoke takes it back. */
export function usePlacePhase(phase: PlacePhase): void {
  const spoke = useRef(false);
  useLayoutEffect(
    () => () => {
      if (!spoke.current) return;
      spoke.current = false;
      usePlaceStore.getState().setPhase("off");
    },
    [],
  );
  useLayoutEffect(() => {
    if (phase === "off" && !spoke.current) return;
    spoke.current = phase !== "off";
    usePlaceStore.getState().setPhase(phase);
  }, [phase]);
}
