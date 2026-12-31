"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { prefersReducedMotion } from "@multica/core/appearance";
import type { Agent } from "@multica/core/types";
import { UI_MOTION_DURATION } from "@multica/ui/lib/motion";
import { createGlide, glidingElements, OVERLAY } from "./box-glide";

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
/** How long after a send the frame may still be putting its columns back. */
const FOLLOW_MS = LEAVING_LIMIT_MS + LANDING_MS + 1000;

/** Where things stood on the first screen, so the leaving one fades in place. */
export interface FirstSpots {
  heroHeight: number;
  belowTop: number;
}

export function useFirstScreen({
  enabled,
  empty,
  docked,
  listKey,
  scene,
  stageRef,
  host,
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
  /** Behind the whole window: its frame moves the column, which the box follows. */
  host: HTMLElement | null;
}) {
  const [sent, setSent] = useState<{ key: string; step: "leaving" | "landing"; spots: FirstSpots } | null>(null);
  const crossing = enabled && !empty && sent?.key === listKey;
  const phase: FirstPhase = crossing ? sent.step : enabled && empty ? "first" : "off";
  const [glide] = useState(createGlide);
  const captured = useRef(false);
  const [justSent, setJustSent] = useState(false);

  /** Keeps where the box stands, to glide it from there once the layout changed. */
  const capture = useCallback(() => {
    const stage = stageRef.current;
    captured.current = Boolean(stage) && !prefersReducedMotion();
    if (captured.current) glide(stage!, null);
  }, [glide, stageRef]);

  const start = useCallback(() => {
    const stage = stageRef.current;
    if (!stage || prefersReducedMotion()) return;
    capture();
    const hero = stage.querySelector<HTMLElement>(`[${OVERLAY}="hero"]`);
    const below = stage.querySelector<HTMLElement>(`[${OVERLAY}="below"]`);
    setJustSent(true);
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
    const stage = stageRef.current;
    if (!captured.current || !stage) return;
    captured.current = false;
    glide(stage, { duration: gone ? GLIDE_MS : LANDING_MS, anchor: "top" });
  }, [gone, docked, glide, stageRef]);

  useEffect(() => {
    if (!justSent) return;
    const timer = setTimeout(() => setJustSent(false), FOLLOW_MS);
    return () => clearTimeout(timer);
  }, [justSent]);

  // The frame's columns come and go around the chat: its box and words follow.
  const following = Boolean(host) && (phase !== "off" || justSent);
  useEffect(() => {
    const stage = stageRef.current;
    if (!following || !host || !stage || typeof ResizeObserver === "undefined") return;
    const sizeOfWindow = () => `${host.clientWidth}x${host.clientHeight}`;
    let size = sizeOfWindow();
    const observer = new ResizeObserver(() => {
      const now = sizeOfWindow();
      // A window being resized is followed as it goes, without easing.
      const eased = now === size && !prefersReducedMotion();
      size = now;
      glide(stage, eased ? { duration: LANDING_MS, anchor: "bottom" } : null);
    });
    glide(stage, null);
    for (const element of [stage, ...glidingElements(stage)]) observer.observe(element);
    return () => observer.disconnect();
  }, [following, host, glide, stageRef]);

  return { phase, spots: crossing ? sent.spots : null, start, cancel, arrive, capture };
}
