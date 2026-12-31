"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useReducedMotion } from "@multica/core/appearance";
import { cn } from "@multica/ui/lib/utils";
import { SoulOrb, type SoulActivity } from "../../../common/soul-orb";
import { useChatLook } from "../chat-look";
import { useAgentEffort } from "../model-panel/use-agent-effort";
import type { ChatSoul } from "./chat-soul";

/** The light at work, by the chat's look; once the answer starts it is a mark. */
export const SOUL_PAGE_SIZE = 72;
export const SOUL_COMPACT_SIZE = 40;
export const SOUL_MARK_SIZE = 24;
const SHRINK_MS = 260;

/**
 * The turn's light. Its box takes the new size at once; the body glides there
 * by scale alone, drawn at the larger of the two until it has arrived.
 */
export function SoulHeadLight({
  soul,
  activity,
  beat,
  live,
}: {
  soul: ChatSoul;
  activity: SoulActivity;
  beat: number;
  /** The turn is being worked on, and no answer is arriving yet. */
  live: boolean;
}) {
  const effort = useAgentEffort(soul.agent);
  const reduceMotion = useReducedMotion();
  const page = useChatLook() === "page";
  const size = live ? (page ? SOUL_PAGE_SIZE : SOUL_COMPACT_SIZE) : SOUL_MARK_SIZE;
  const [settled, setSettled] = useState(size);
  const drawn = Math.max(size, settled);
  useEffect(() => {
    if (settled === size) return;
    const timer = setTimeout(() => setSettled(size), reduceMotion ? 0 : SHRINK_MS);
    return () => clearTimeout(timer);
  }, [reduceMotion, settled, size]);

  const body = useRef<HTMLSpanElement>(null);
  const before = useRef({ size, drawn: size });
  useLayoutEffect(() => {
    const element = body.current;
    const from = before.current;
    before.current = { size, drawn };
    if (!element || (from.size === size && from.drawn === drawn)) return;
    if (from.drawn !== drawn) {
      // Another canvas size: first stand where the light was, without moving.
      element.style.transition = "none";
      element.style.scale = String(from.size / drawn);
      void element.offsetWidth;
      element.style.transition = "";
    }
    element.style.scale = String(size / drawn);
  }, [drawn, size]);

  return (
    <span data-slot={live ? "soul-live" : "soul-mark"} className="relative block shrink-0" style={{ width: size, height: size }}>
      <span
        ref={body}
        className="absolute top-0 left-0 block origin-top-left transition-[scale] duration-260 ease-ui-out motion-reduce:transition-none"
      >
        <SoulOrb
          name={soul.light.letters}
          seed={soul.light.seed}
          weave={soul.light.weave}
          hue={soul.light.hue}
          effort={effort}
          activity={activity}
          beat={beat}
          size={drawn}
          interactive={live}
        />
      </span>
    </span>
  );
}

/** What stands beside the light: the stage and its time, or how long it took. */
export function SoulHeadText({
  live,
  label,
  elapsed,
  shimmer,
}: {
  live: boolean;
  label: string;
  elapsed?: string;
  shimmer?: boolean;
}) {
  const page = useChatLook() === "page";
  if (!live) {
    return label ? <span className="min-w-0 truncate text-muted-foreground tabular-nums">{label}</span> : null;
  }
  return (
    <span className={cn("flex min-w-0", page ? "flex-col" : "items-baseline gap-2 whitespace-nowrap")}>
      <span
        className={cn("truncate font-medium", shimmer ? "chat-think__shimmer" : page ? "text-foreground" : "text-muted-foreground")}
        data-text={shimmer ? label : undefined}
      >
        {label}
      </span>
      <span className="shrink-0 font-normal text-faint-foreground tabular-nums">{elapsed}</span>
    </span>
  );
}
