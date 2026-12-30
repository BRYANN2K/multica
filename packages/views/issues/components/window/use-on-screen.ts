import { useCallback, useState } from "react";

/** A card flung past is not being looked at: it reads nothing. */
const DWELL_MS = 200;

/**
 * True once the element holding the returned ref's node has stayed in sight,
 * its scroll containers counted: a mounted card is not always a visible one.
 */
export function useOnScreen() {
  const [onScreen, setOnScreen] = useState(() => typeof IntersectionObserver === "undefined");
  // The ref sits on a marker: a box that is empty until something is read is never in sight.
  const ref = useCallback((marker: HTMLElement | null) => {
    const target = marker?.parentElement;
    if (!target || typeof IntersectionObserver === "undefined") return;
    let dwell: ReturnType<typeof setTimeout> | undefined;
    const observer = new IntersectionObserver((entries) => {
      clearTimeout(dwell);
      if (entries.at(-1)!.isIntersecting) dwell = setTimeout(() => setOnScreen(true), DWELL_MS);
      else setOnScreen(false);
    });
    observer.observe(target);
    return () => {
      clearTimeout(dwell);
      observer.disconnect();
    };
  }, []);
  return { ref, onScreen };
}
