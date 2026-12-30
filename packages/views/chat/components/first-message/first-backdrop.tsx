"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useChatStore } from "@multica/core/chat";
import type { Agent } from "@multica/core/types";
import { cn } from "@multica/ui/lib/utils";
import { useAgentEffort } from "../model-panel/use-agent-effort";
import { useSoulName } from "./agent-mark";
import { glideLeft } from "./box-glide";
import { FirstScene } from "./scene";
import type { SceneLight } from "./scene/stage";
import type { FirstSceneProps } from "./scene-props";
import { SceneVeils } from "./scene-veils";
import type { FirstPhase } from "./use-first-screen";

const BOX = '[data-slot="chat-input-surface"]';
const BAND = '[data-slot="first-agent-band"]:not([inert])';
/** A draft taller than this share of the window leaves the title no place. */
const LONG_DRAFT = 0.36;

type Spots = Pick<FirstSceneProps, "boxTop" | "title" | "room"> & {
  /** The width of the window's place, for what is laid over it. */
  width: number;
  crowded: boolean;
};

/** Everything is measured from the scene's corner: the window's place, or the stage itself. */
function measure(stage: HTMLElement, host: HTMLElement | null): Spots {
  const area = stage.getBoundingClientRect();
  const scene = host?.getBoundingClientRect() ?? area;
  const surface = stage.querySelector(BOX);
  const box = surface?.getBoundingClientRect();
  // The agents to choose from take the title's place, and its calm.
  const title = (stage.querySelector(BAND) ?? stage.querySelector("[data-first-title]"))?.getBoundingClientRect();
  return {
    boxTop:
      surface && box ? Math.round(box.top - glideLeft(stage, surface) - scene.top) : (host ?? stage).clientHeight,
    title: title ? { top: Math.round(title.top - scene.top), bottom: Math.round(title.bottom - scene.top) } : null,
    room: host ? { left: Math.round(area.left - scene.left), right: Math.round(area.right - scene.left) } : undefined,
    width: Math.round(scene.width),
    crowded: Boolean(host && box && box.height > scene.height * LONG_DRAFT),
  };
}

/** Where the box, the title and the column stand, followed by size changes alone. */
function useSpots(
  stageRef: RefObject<HTMLDivElement | null>,
  host: HTMLElement | null,
  follow: boolean,
  layout: string,
): Spots {
  const [spots, setSpots] = useState<Spots>({ boxTop: 0, title: null, width: 0, crowded: false });
  // Not a layout effect: the stage is this component's parent, whose ref is not set yet then.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !follow) return;
    const update = () => {
      const next = measure(stage, host);
      setSpots((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    // The starters take what is left under the box: they resize whenever it moves.
    const observer = new ResizeObserver(update);
    const watched = stage.querySelectorAll(`[data-first-overlay], [data-first-title], ${BOX}`);
    for (const element of [stage, ...(host ? [host] : []), ...watched]) observer.observe(element);
    return () => observer.disconnect();
  }, [stageRef, host, follow, layout]);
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

/**
 * Feeds the place behind the first message with what the screen knows: in the
 * chat, or behind the whole window when it lends one.
 */
export function FirstBackdrop({
  stageRef,
  host,
  phase,
  agent,
  picking,
  panelOpen,
  draftKey,
  light,
  onCrowded,
  onArrived,
}: {
  stageRef: RefObject<HTMLDivElement | null>;
  host: HTMLElement | null;
  phase: Exclude<FirstPhase, "off">;
  /** The one shown: the chosen agent, or the one being looked at. */
  agent: Agent;
  picking: boolean;
  panelOpen: boolean;
  draftKey: string;
  light: RefObject<SceneLight | null>;
  /** The draft has grown over the title's place. */
  onCrowded: (crowded: boolean) => void;
  onArrived: () => void;
}) {
  const soulName = useSoulName();
  const effort = useAgentEffort(agent);
  const written = useChatStore(
    (s) => Boolean(s.inputDrafts?.[draftKey]?.trim()) || (s.inputDraftAttachments?.[draftKey]?.length ?? 0) > 0,
  );
  const spots = useSpots(stageRef, host, phase === "first", `${picking} ${panelOpen}`);
  const beat = useKeyBeat(stageRef);
  const place = useStandstill(stageRef, phase !== "first" && !host);
  const leaving = phase !== "first";
  const crowded = !leaving && spots.crowded;
  useEffect(() => {
    onCrowded(crowded);
    return () => onCrowded(false);
  }, [crowded, onCrowded]);

  const scene = (
    <div
      ref={place}
      data-first-overlay="scene"
      className={cn(
        "pointer-events-none absolute inset-0 overflow-hidden transition-opacity duration-260 motion-reduce:transition-none",
        !host && "-z-10",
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
        title={!leaving && !panelOpen && !crowded ? spots.title : null}
        leaving={leaving}
        onArrived={onArrived}
        whole={Boolean(host)}
        room={spots.room}
        light={light}
      />
      {spots.room && <SceneVeils left={spots.room.left} right={spots.width - spots.room.right} leaving={leaving} />}
    </div>
  );
  return host ? createPortal(scene, host) : scene;
}
