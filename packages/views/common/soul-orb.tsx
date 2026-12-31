"use client";

import { memo, useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { useReducedMotion } from "@multica/core/appearance";
import { cn } from "@multica/ui/lib/utils";
import { useRunAnimationVisibility } from "../issues/components/use-run-comment-motion";
import { SoulBody } from "./soul-body";
import { animateSoul, onSoulTheme, soulBitmap, soulPalette, SOUL_RANK } from "./soul-loop";

/** What the agent is doing, as far as the app knows. */
export type SoulActivity =
  | "rest"
  | "waiting"
  | "thinking"
  | "writing"
  | "reading"
  | "searching"
  | "running"
  | "editing"
  | "browsing"
  | "done"
  | "failed"
  /** Needs an answer from a person. */
  | "asking"
  /** Its machine cannot be reached. */
  | "offline"
  /** Retired, or with no machine to run on. */
  | "asleep"
  /** Its account has nothing left until the quota resets. */
  | "quota";

export interface SoulOrbProps {
  /** The light's letters, or the name from `soulNameOf`: they make the body. */
  name: string;
  /** Picks another body for the same letters; 0 is the letters' own. */
  seed?: number;
  /** How the threads are laid; absent, the letters pick. */
  weave?: number | null;
  /** The light's own color; absent, it takes the color of its effort. */
  hue?: number;
  /** Where the effort stands, 0 to 1. Null when the model has no levels. */
  effort: number | null;
  activity?: SoulActivity;
  /** Goes up by one with each real event of the run. Each one sends a wave through the body. */
  beat?: number;
  /** In pixels. */
  size: number;
  /** Answers the pointer: looks at it, turns under the hand. */
  interactive?: boolean;
  className?: string;
}

/** The states of a run under way: their lights move first. */
export const WORKING: ReadonlySet<SoulActivity> = new Set(["thinking", "writing", "reading", "searching", "running", "editing", "browsing"]);

/** Past this, a press is a turn of the body and not a click. */
const DRAG_PIXELS = 4;
const MAX_DPR = 2;

interface Drag {
  id: number;
  x: number;
  y: number;
  time: number;
  travel: number;
  speed: { x: number; y: number };
}

/** An agent as a body of light made from its name. Its size and color follow the effort. */
export const SoulOrb = memo(function SoulOrb({
  name,
  seed,
  weave,
  hue,
  effort,
  activity = "rest",
  beat = 0,
  size,
  interactive = false,
  className,
}: SoulOrbProps) {
  const reduceMotion = useReducedMotion();
  const { ref: visibilityRef, visible } = useRunAnimationVisibility<HTMLCanvasElement>();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ref = useCallback(
    (node: HTMLCanvasElement | null) => {
      canvasRef.current = node;
      visibilityRef(node);
    },
    [visibilityRef],
  );
  const [body] = useState(() => new SoulBody(name, effort, activity, { seed, weave, hue }));
  const heard = useRef(beat);
  const drag = useRef<Drag | null>(null);
  const dragged = useRef(false);
  const seen = useRef({ size, visible });
  seen.current = { size, visible };
  const leave = useRef<(() => void) | null>(null);

  const paint = useCallback(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const palette = soulPalette();
    const { size: shown } = seen.current;
    const key = body.restKey();
    const bitmap =
      key &&
      soulBitmap(`${key}|${canvas.width}|${palette.version}`, canvas.width, (still) => body.draw(still, canvas.width, shown, palette));
    if (bitmap) {
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0);
    } else {
      body.draw(context, canvas.width, shown, palette);
    }
  }, [body]);

  const step = useCallback(
    (seconds: number) => {
      const more = body.step(seconds);
      paint();
      return more && seen.current.visible;
    },
    [body, paint],
  );

  const hold = useCallback(() => {
    body.hold();
    paint();
  }, [body, paint]);
  const rank = interactive ? SOUL_RANK.held : WORKING.has(activity) ? SOUL_RANK.working : SOUL_RANK.passing;

  /** Paints what changed, and joins the loop for as long as something moves. */
  const wake = useCallback(() => {
    paint();
    if (body.moving() && seen.current.visible) leave.current = animateSoul(step, { rank, hold });
    else leave.current?.();
  }, [body, hold, paint, rank, step]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const pixels = Math.round(size * Math.min(MAX_DPR, window.devicePixelRatio || 1));
    if (canvas.width !== pixels) canvas.width = canvas.height = pixels;
    body.set(name, effort, activity, reduceMotion, { seed, weave, hue });
    if (beat > heard.current) body.ripple();
    heard.current = beat;
    wake();
  }, [activity, beat, body, effort, hue, name, reduceMotion, seed, size, visible, wake, weave]);

  useEffect(() => {
    const unwatch = onSoulTheme(wake);
    return () => {
      unwatch();
      leave.current?.();
    };
  }, [wake]);

  const local = (event: PointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const half = box.width / 2 || 1;
    return { x: (event.clientX - box.left - half) / half, y: (box.top + half - event.clientY) / half };
  };

  const handlers = interactive
    ? {
        onPointerDown: (event: PointerEvent<HTMLCanvasElement>) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp, travel: 0, speed: { x: 0, y: 0 } };
          dragged.current = false;
        },
        onPointerMove: (event: PointerEvent<HTMLCanvasElement>) => {
          const held = drag.current;
          if (held?.id !== event.pointerId) {
            body.hover(local(event));
            wake();
            return;
          }
          const dx = event.clientX - held.x;
          const dy = event.clientY - held.y;
          held.travel += Math.hypot(dx, dy);
          const seconds = Math.max(0.008, (event.timeStamp - held.time) / 1000);
          held.x = event.clientX;
          held.y = event.clientY;
          held.time = event.timeStamp;
          if (held.travel <= DRAG_PIXELS) return;
          dragged.current = true;
          // One to one with the surface under the finger.
          const radius = size * 0.34;
          held.speed = { x: dx / radius / seconds, y: dy / radius / seconds };
          body.turn(dx / radius, dy / radius);
          wake();
        },
        onPointerUp: (event: PointerEvent<HTMLCanvasElement>) => {
          const held = drag.current;
          drag.current = null;
          if (held?.id !== event.pointerId) return;
          if (!dragged.current) body.ripple();
          else if (event.timeStamp - held.time < 80) body.release(held.speed.x, held.speed.y);
          wake();
        },
        onPointerCancel: () => {
          drag.current = null;
        },
        onPointerLeave: () => {
          body.hover(null);
          wake();
        },
        // A drag that ends on the light must not click what holds it.
        onClickCapture: (event: MouseEvent<HTMLCanvasElement>) => {
          if (!dragged.current) return;
          dragged.current = false;
          event.preventDefault();
          event.stopPropagation();
        },
      }
    : undefined;

  return (
    <canvas
      ref={ref}
      aria-hidden
      data-slot="soul-orb"
      data-activity={activity}
      style={{ width: size, height: size }}
      className={cn("block shrink-0", interactive && "touch-pan-y cursor-grab active:cursor-grabbing", className)}
      {...handlers}
    />
  );
});
