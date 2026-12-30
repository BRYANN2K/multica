"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";
import type { Agent } from "@multica/core/types";
import { UI_EASE_OUT_CSS } from "@multica/ui/lib/motion";
import { AgentMark } from "./agent-mark";
import type { SceneLight } from "./scene/stage";
import { LANDING_MS } from "./use-first-screen";

const SIZE = 64;

/** Where the turn's light is, or the head of the turn when it has none. */
function landingSpot(stage: HTMLElement) {
  const live = [...stage.querySelectorAll('[data-slot="soul-live"]')].at(-1);
  if (live) {
    const rect = live.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, scale: rect.width / SIZE };
  }
  const turn = [...stage.querySelectorAll('[data-mc="chat-message"][data-role="assistant"]')].at(-1);
  const rect = turn?.firstElementChild?.getBoundingClientRect() ?? turn?.getBoundingClientRect();
  return rect ? { x: rect.left + 12, y: rect.top + 12, scale: 0.375 } : null;
}

/** The light leaves where the place last showed it for the turn that begins. */
export function SoulFlight({
  agent,
  stageRef,
  light,
}: {
  agent: Agent;
  stageRef: RefObject<HTMLDivElement | null>;
  light: RefObject<SceneLight | null>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // A frame later: the window's frame has put its columns back by then.
    const next = requestAnimationFrame(() => {
      const stage = stageRef.current;
      const flight = ref.current;
      if (!stage || !flight) return;
      const box = stage.getBoundingClientRect();
      const half = SIZE / 2;
      const seen = light.current;
      const scene = seen?.scene.getBoundingClientRect();
      const x = seen && scene ? scene.left + seen.x - box.left : box.width / 2;
      const y = seen && scene ? scene.top + seen.y - box.top : box.height * 0.42;
      const from = `translate(${x - half}px, ${y - half}px)`;
      const spot = landingSpot(stage);
      const to = spot
        ? `translate(${spot.x - box.left - half}px, ${spot.y - box.top - half}px) scale(${spot.scale})`
        : from;
      flight.animate?.(
        [
          { transform: from, opacity: 1 },
          { transform: to, opacity: 1, offset: 0.8 },
          { transform: to, opacity: 0 },
        ],
        { duration: LANDING_MS, easing: UI_EASE_OUT_CSS, fill: "forwards" },
      );
    });
    return () => cancelAnimationFrame(next);
  }, [stageRef, light]);

  return (
    <div
      ref={ref}
      aria-hidden
      data-first-overlay="flight"
      className="pointer-events-none absolute top-0 left-0 z-20 flex size-16 items-center justify-center opacity-0"
    >
      <AgentMark agent={agent} size={SIZE} avatar="2xl" />
    </div>
  );
}
