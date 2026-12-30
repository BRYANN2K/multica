"use client";

import { useEffect, useRef } from "react";
import { useReducedMotion } from "@multica/core/appearance";
import { cn } from "@multica/ui/lib/utils";
import type { FirstSceneProps } from "../scene-props";
import { LEAVE_SECONDS } from "./simulation";
import { mountStage, openSurface, type Stage, type StageInput, type Surface } from "./stage";

/** The place behind the first message. Purely decorative. */
export function FirstScene(props: FirstSceneProps & Pick<StageInput, "whole" | "light">) {
  const { leaving, className } = props;
  const reduceMotion = useReducedMotion();
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);
  const latest = useRef(props);

  useEffect(() => {
    latest.current = props;
    stage.current?.update(props);
  });

  useEffect(() => {
    const element = host.current!;
    let surface: Surface | null = null;
    // In tasks of their own: a cold GPU takes its time, and neither making the
    // context nor the shaders may lengthen the task that shows the message box.
    let next = setTimeout(() => {
      surface = openSurface(element);
      next = setTimeout(() => {
        stage.current = mountStage(element, surface!, latest.current, reduceMotion);
      });
    });
    return () => {
      clearTimeout(next);
      if (stage.current) stage.current.dispose();
      else surface?.close();
      stage.current = null;
    };
  }, [reduceMotion]);

  // A timer, not the drawing, says the camera has arrived: nothing drawn or
  // hidden meanwhile can keep the message waiting.
  useEffect(() => {
    if (!leaving) return;
    const wait = stage.current?.animates() ? LEAVE_SECONDS * 1000 : 0;
    const timer = setTimeout(() => latest.current.onArrived(), wait);
    return () => clearTimeout(timer);
  }, [leaving]);

  return (
    <div
      ref={host}
      aria-hidden
      data-slot="first-scene"
      className={cn("pointer-events-none relative overflow-hidden bg-(--scene-ground)", className)}
    />
  );
}
