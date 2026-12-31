import { useEffect, useState } from "react";

/** How long after it starts the app leaves alone the reads nobody waits for. */
export const UNWATCHED_AFTER_MS = 10_000;

/**
 * How many of a long list of reads may run: none at first, then `step` more
 * than have finished. For numbers and watches that no screen waits for.
 */
export function useGradual(finished: number, after = UNWATCHED_AFTER_MS, step = 4): number {
  const [started, setStarted] = useState(after <= 0);
  useEffect(() => {
    if (started) return;
    const timer = setTimeout(() => setStarted(true), after);
    return () => clearTimeout(timer);
  }, [started, after]);
  return started ? finished + step : 0;
}
