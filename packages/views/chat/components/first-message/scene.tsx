"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { usePlaceStore, type PlaceHome } from "@multica/core/window";
import { InlinePlace } from "../../../common/place";
import { DIVE_MS, THROUGH } from "../../../common/place/simulation";
import type { FirstSceneProps } from "./scene-props";

/** What the place is told, without what stays with React. */
function homeOf({ onArrived: _, framed: __, className: ___, ...home }: FirstSceneProps): PlaceHome {
  return home;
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
    const wait = usePlaceStore.getState().live ? DIVE_MS * THROUGH : 0;
    const timer = setTimeout(() => latest.current.onArrived(), wait);
    return () => clearTimeout(timer);
  }, [leaving]);

  return framed ? null : <InlinePlace className={className} home={homeOf(props)} />;
}
