"use client";

import type { CSSProperties } from "react";
import { cn } from "@multica/ui/lib/utils";

/** `rest` draws nothing: a quiet picture is an agent with nothing to do. */
export type BotRingState = "work" | "wait" | "failed" | "rest";

/**
 * The state of an agent, around its picture: turning at work, warning colour
 * when it waits for someone, red when it failed. Goes in a `relative` box with
 * the avatar. Say the state in words next to it, or pass `label`.
 */
export function BotRing({ state, small = false, label, className }: { state: BotRingState; small?: boolean; label?: string; className?: string }) {
  if (state === "rest") return null;
  return (
    <span
      data-state={state}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("bot-ring", state === "work" && "animate-bot-ring", className)}
      style={small ? ({ "--bot-ring-gap": "2px", "--bot-ring-width": "1.25px" } as CSSProperties) : undefined}
    />
  );
}
