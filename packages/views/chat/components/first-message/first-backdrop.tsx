"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useChatStore } from "@multica/core/chat";
import type { Agent } from "@multica/core/types";
import { cn } from "@multica/ui/lib/utils";
import { useAgentEffort } from "../model-panel/use-agent-effort";
import { useSoulName } from "./agent-mark";
import { FirstScene } from "./scene";
import type { FirstSceneProps } from "./scene-props";
import { glideLeft, type FirstPhase } from "./use-first-screen";

const BOX = '[data-slot="chat-input-surface"]';
const BAND = '[data-slot="first-agent-band"]:not([inert])';

type Spots = Pick<FirstSceneProps, "boxTop" | "title">;

function measure(stage: HTMLElement): Spots {
  const top = stage.getBoundingClientRect().top;
  const surface = stage.querySelector(BOX);
  const box = surface?.getBoundingClientRect();
  // The agents to choose from take the title's place, and its calm.
  const title = (stage.querySelector(BAND) ?? stage.querySelector("[data-first-title]"))?.getBoundingClientRect();
  return {
    boxTop: surface && box ? Math.round(box.top - glideLeft(stage, surface) - top) : stage.clientHeight,
    title: title ? { top: Math.round(title.top - top), bottom: Math.round(title.bottom - top) } : null,
  };
}

/** Where the box and the title stand, followed by size changes alone. */
function useSpots(stageRef: RefObject<HTMLDivElement | null>, follow: boolean, layout: string): Spots {
  const [spots, setSpots] = useState<Spots>({ boxTop: 0, title: null });
  // Not a layout effect: the stage is this component's parent, whose ref is not set yet then.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !follow) return;
    const update = () => {
      const next = measure(stage);
      setSpots((current) =>
        current.boxTop === next.boxTop &&
        current.title?.top === next.title?.top &&
        current.title?.bottom === next.title?.bottom
          ? current
          : next,
      );
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    // The starters take what is left under the box: they resize whenever it moves.
    const observer = new ResizeObserver(update);
    for (const element of [stage, ...stage.querySelectorAll(`[data-first-overlay], [data-first-title], ${BOX}`)]) {
      observer.observe(element);
    }
    return () => observer.disconnect();
  }, [stageRef, follow, layout]);
  return spots;
}

/**
 * The chat's header comes in while the message leaves and pushes the stage
 * down: the place stays where it was, over the header, until it is crossed.
 */
function useStandstill(stageRef: RefObject<HTMLDivElement | null>, moving: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const top = useRef<number | null>(null);
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const now = stage.getBoundingClientRect().top;
    if (!moving) top.current = now;
    else if (ref.current && top.current !== null) ref.current.style.top = `${Math.min(0, top.current - now)}px`;
  });
  return ref;
}

/** One more for each key typed in the message box. */
function useKeyBeat(stageRef: RefObject<HTMLDivElement | null>): number {
  const [beat, setBeat] = useState(0);
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onInput = (event: Event) => {
      if ((event.target as Element).closest?.(BOX)) setBeat((count) => count + 1);
    };
    stage.addEventListener("input", onInput, true);
    return () => stage.removeEventListener("input", onInput, true);
  }, [stageRef]);
  return beat;
}

/** Feeds the place behind the first message with what the screen knows. */
export function FirstBackdrop({
  stageRef,
  phase,
  agent,
  picking,
  panelOpen,
  draftKey,
  onArrived,
}: {
  stageRef: RefObject<HTMLDivElement | null>;
  phase: Exclude<FirstPhase, "off">;
  /** The one shown: the chosen agent, or the one being looked at. */
  agent: Agent;
  picking: boolean;
  panelOpen: boolean;
  draftKey: string;
  onArrived: () => void;
}) {
  const soulName = useSoulName();
  const effort = useAgentEffort(agent);
  const written = useChatStore(
    (s) => Boolean(s.inputDrafts?.[draftKey]?.trim()) || (s.inputDraftAttachments?.[draftKey]?.length ?? 0) > 0,
  );
  const spots = useSpots(stageRef, phase === "first", `${picking} ${panelOpen}`);
  const beat = useKeyBeat(stageRef);
  const place = useStandstill(stageRef, phase !== "first");

  return (
    <div
      ref={place}
      data-first-overlay="scene"
      className={cn(
        "pointer-events-none absolute inset-0 -z-10 overflow-hidden transition-opacity duration-260 motion-reduce:transition-none",
        phase === "landing" && "opacity-0",
      )}
    >
      <FirstScene
        className="size-full"
        soul={soulName(agent)}
        effort={effort}
        picking={picking}
        awake={written || panelOpen || picking}
        beat={beat}
        boxTop={spots.boxTop}
        title={phase === "first" && !panelOpen ? spots.title : null}
        leaving={phase !== "first"}
        onArrived={onArrived}
      />
    </div>
  );
}
