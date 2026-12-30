"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { prefersReducedMotion } from "@multica/core/appearance";
import type { Agent } from "@multica/core/types";
import { UI_EASE_OUT_CSS, UI_MOTION_DURATION } from "@multica/ui/lib/motion";

/** What the Chat page lends to the first screen. */
export interface FirstScreenOptions {
  /** The agents the person can talk to. */
  agents: Agent[];
  /** Nothing sent yet in any chat. */
  firstTime?: boolean;
  onChooseAgent: (agent: Agent) => void;
}

/**
 * `first` is the empty chat's own screen. Sending goes `leaving` (the place is
 * crossed) then `landing` (the discussion comes in), and ends at `off`.
 */
export type FirstPhase = "off" | "first" | "leaving" | "landing";

/** The camera has this long to arrive; with the landing it stays under 1.6 s. */
export const LEAVING_LIMIT_MS = 1300;
export const LANDING_MS = UI_MOTION_DURATION.narrative * 1000;

/** The box goes down with the camera; called back, it returns at once. */
const GLIDE_MS = 560;

/** Where things stood on the first screen, so the leaving one fades in place. */
export interface FirstSpots {
  heroHeight: number;
  belowTop: number;
}

const OVERLAY = "data-first-overlay";

/** The boxes laid out in the stage, through the wrappers that have none of their own. */
function* dockParts(parent: Element): Generator<HTMLElement> {
  for (const child of parent.children) {
    if (child.hasAttribute(OVERLAY)) continue;
    if (getComputedStyle(child).display === "contents") yield* dockParts(child);
    else yield child as HTMLElement;
  }
}

function dockTops(stage: HTMLElement): Map<HTMLElement, number> {
  const tops = new Map<HTMLElement, number>();
  for (const part of dockParts(stage)) {
    const rect = part.getBoundingClientRect();
    if (rect.height > 0) tops.set(part, rect.top);
  }
  return tops;
}

/** How far the message box still has to glide, in pixels. */
export function glideLeft(stage: HTMLElement, box: Element): number {
  for (const part of dockParts(stage)) {
    if (!part.contains(box)) continue;
    const { transform } = getComputedStyle(part);
    return transform && transform !== "none" ? new DOMMatrixReadOnly(transform).m42 : 0;
  }
  return 0;
}

export function useFirstScreen({
  enabled,
  empty,
  docked,
  listKey,
  scene,
  stageRef,
}: {
  enabled: boolean;
  empty: boolean;
  /** The box is open: it stands at the bottom, clear of the light. */
  docked: boolean;
  /** Stays the same while a new chat gets its session, changes on a switch. */
  listKey: string;
  /** A place is drawn, so leaving waits for its camera. */
  scene: boolean;
  stageRef: RefObject<HTMLDivElement | null>;
}) {
  const [sent, setSent] = useState<{ key: string; step: "leaving" | "landing"; spots: FirstSpots } | null>(null);
  const crossing = enabled && !empty && sent?.key === listKey;
  const phase: FirstPhase = crossing ? sent.step : enabled && empty ? "first" : "off";
  const before = useRef<Map<HTMLElement, number> | null>(null);

  /** Keeps where the box stands, to glide it from there once the layout changed. */
  const capture = useCallback(() => {
    const stage = stageRef.current;
    before.current = stage && !prefersReducedMotion() ? dockTops(stage) : null;
  }, [stageRef]);

  const start = useCallback(() => {
    const stage = stageRef.current;
    if (!stage || prefersReducedMotion()) return;
    capture();
    const hero = stage.querySelector<HTMLElement>(`[${OVERLAY}="hero"]`);
    const below = stage.querySelector<HTMLElement>(`[${OVERLAY}="below"]`);
    setSent({
      key: listKey,
      step: "leaving",
      spots: { heroHeight: hero?.offsetHeight ?? 0, belowTop: below?.offsetTop ?? 0 },
    });
  }, [capture, listKey, stageRef]);

  /** The send was refused: back to the first screen, the draft is the composer's. */
  const cancel = useCallback(() => {
    capture();
    setSent(null);
  }, [capture]);

  const arrive = useCallback(() => {
    setSent((current) => (current?.step === "leaving" ? { ...current, step: "landing" } : current));
  }, []);

  const step = sent?.step;
  useEffect(() => {
    if (!step) return;
    const timer = setTimeout(
      () => (step === "leaving" ? arrive() : setSent(null)),
      step === "leaving" ? (scene ? LEAVING_LIMIT_MS : LANDING_MS) : LANDING_MS,
    );
    return () => clearTimeout(timer);
  }, [step, scene, arrive]);

  const gone = phase !== "first";
  useLayoutEffect(() => {
    const tops = before.current;
    const stage = stageRef.current;
    if (!tops || !stage) return;
    before.current = null;
    for (const [element, top] of dockTops(stage)) {
      const from = tops.get(element);
      if (from === undefined || Math.abs(from - top) < 1) continue;
      element.animate?.(
        [{ transform: `translateY(${from - top}px)` }, { transform: "none" }],
        { duration: gone ? GLIDE_MS : LANDING_MS, easing: UI_EASE_OUT_CSS },
      );
    }
  }, [gone, docked, stageRef]);

  return { phase, spots: crossing ? sent.spots : null, start, cancel, arrive, capture };
}
