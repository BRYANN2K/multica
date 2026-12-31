"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { onPlaceDive, placeCrosses, skipPlaceDive, usePlaceStore, type PlaceHome } from "@multica/core/window";
import { InlinePlace } from "../../../common/place";
import { DIVE_MS, THROUGH } from "../../../common/place/simulation";
import type { FirstSceneProps } from "./scene-props";

/**
 * A send that holds the page this long is a machine, or a page, on which the
 * window would open and close over a screen that lags behind it.
 */
export const SLOW_SEND_MS = 300;

/** What the place is told, without what stays with React. */
function homeOf({ onArrived: _, framed: __, className: ___, ...home }: FirstSceneProps): PlaceHome {
  return { ...home, quick: !placeCrosses() };
}

/** The place behind the first message. Purely decorative. */
export function FirstScene(props: FirstSceneProps) {
  const { framed, leaving, className } = props;
  const latest = useRef(props);

  useLayoutEffect(() => {
    latest.current = props;
    if (framed) usePlaceStore.getState().setHome(homeOf(props));
  });
  useLayoutEffect(() => {
    if (!framed) return;
    return () => usePlaceStore.getState().setHome(null);
  }, [framed]);

  // A timer, not the drawing, says the camera has arrived: nothing drawn or
  // hidden meanwhile can keep the message waiting.
  useEffect(() => {
    if (!leaving) return;
    const { live, divedAt } = usePlaceStore.getState();
    const from = divedAt || performance.now();
    if (divedAt) usePlaceStore.setState({ divedAt: 0 });
    const crosses = live && placeCrosses();
    const arrive = () => latest.current.onArrived();
    const timer = setTimeout(arrive, crosses ? Math.max(0, DIVE_MS * THROUGH - (performance.now() - from)) : 0);
    // The first frame the page gets back says how long sending held it.
    const frame = requestAnimationFrame(() => {
      const slow = performance.now() - from > SLOW_SEND_MS;
      if (divedAt) usePlaceStore.setState({ slow });
      if (slow && crosses) skipPlaceDive();
    });
    // The crossing can be given up once it is under way.
    const stop = onPlaceDive((go) => {
      if (!go) arrive();
    });
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      stop();
    };
  }, [leaving]);

  return framed ? null : <InlinePlace className={className} home={homeOf(props)} />;
}
