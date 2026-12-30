"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, animate, motion, useMotionValue, useTransform } from "motion/react";
import { useReducedMotion } from "@multica/core/appearance";
import type { RuntimeModelThinkingLevel } from "@multica/core/types";
import { UI_EASE_OUT, UI_MOTION_DURATION, UI_SPRING_SNAPPY } from "@multica/ui/lib/motion";
import { cn } from "@multica/ui/lib/utils";

const BARS = 45;
/** How far a drag may pull the handle past an end, as a share of the track. */
const PULL = 0.02;
/** Arrow keys walk several levels in a row: only the one they stop on is saved. */
const KEY_COMMIT_MS = 450;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const bell = (distance: number, width: number) => Math.exp(-((distance / width) ** 2));

/**
 * How hard the model thinks, as one control to drag: the bars rise with the
 * effort, swell under the handle, and light up to where it stands. It follows
 * the pointer exactly and settles on a level when released.
 *
 * `value` outside `levels` means no level is set: the handle rests, unlit, on
 * `restingLevel` and the caller names that state with `unsetLabel`.
 */
export function EffortSlider({
  levels,
  value,
  restingLevel,
  label,
  unsetLabel,
  startLabel,
  endLabel,
  action,
  onChange,
}: {
  levels: RuntimeModelThinkingLevel[];
  value: string;
  restingLevel?: string;
  label: string;
  unsetLabel: string;
  startLabel: string;
  endLabel: string;
  /** Beside the title, e.g. the way back to no level. */
  action?: React.ReactNode;
  onChange: (value: string) => void;
}) {
  const reduceMotion = useReducedMotion();
  const last = levels.length - 1;
  const saved = levels.findIndex((level) => level.value === value);
  // The level under the handle while a drag or the arrow keys are moving it.
  const [moving, setMoving] = useState<number | null>(null);
  const [grabbed, setGrabbed] = useState(false);
  const index = moving ?? saved;
  const resting = levels.findIndex((level) => level.value === restingLevel);
  const stop = index >= 0 ? index : resting >= 0 ? resting : Math.floor(last / 2);

  const position = useMotionValue(stop / last);
  const swell = useMotionValue(0.55);
  const wave = useMotionValue(-1);
  const handleX = useTransform(position, (p) => `${p * 100}%`);
  const trackRef = useRef<HTMLDivElement>(null);
  const barsRef = useRef<HTMLDivElement>(null);
  const lit = index >= 0;

  // One pass over the bars per frame, straight to the DOM: a drag never
  // re-renders. The bars slide behind a clipped edge, so their tops stay round.
  const draw = useCallback(() => {
    const bars = barsRef.current?.children;
    if (!bars) return;
    const p = position.get();
    const lift = swell.get();
    const front = wave.get();
    for (let i = 0; i < bars.length; i++) {
      const at = i / (bars.length - 1);
      const height =
        0.12 + 0.7 * at ** 1.25 + 0.24 * lift * bell(at - p, 0.06) + 0.18 * bell(at - front, 0.09);
      const bar = bars[i] as HTMLElement;
      bar.style.transform = `translateY(${(1 - Math.min(1, height)) * 100}%)`;
      bar.toggleAttribute("data-on", lit && at <= p + 0.004);
    }
  }, [lit, position, swell, wave]);
  useLayoutEffect(() => {
    draw();
    const off = [position, swell, wave].map((v) => v.on("change", draw));
    return () => off.forEach((unsubscribe) => unsubscribe());
  }, [draw, position, swell, wave]);

  const settle = useCallback(
    (to: number) => {
      if (reduceMotion) position.set(to);
      // The spring picks up the speed the pointer left the handle with.
      else animate(position, to, UI_SPRING_SNAPPY);
    },
    [position, reduceMotion],
  );
  useEffect(() => {
    if (!grabbed) settle(stop / last);
  }, [grabbed, last, settle, stop]);

  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; save: () => void } | null>(null);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  const commit = (next: number, delay = 0) => {
    if (pending.current) clearTimeout(pending.current.timer);
    const save = () => {
      pending.current = null;
      setMoving(null);
      if (next !== saved) onChangeRef.current(levels[next]!.value);
    };
    if (delay) pending.current = { timer: setTimeout(save, delay), save };
    else save();
    if (next === last && next !== index && !reduceMotion) {
      wave.set(-0.2);
      animate(wave, 1.2, { duration: 0.7, ease: UI_EASE_OUT });
    }
  };
  // Closing the menu right after an arrow key still saves that level.
  useEffect(
    () => () => {
      if (!pending.current) return;
      clearTimeout(pending.current.timer);
      pending.current.save();
    },
    [],
  );

  const drag = useRef<{ offset: number; moved: boolean } | null>(null);
  const pointerAt = (clientX: number) => {
    const box = trackRef.current!.getBoundingClientRect();
    return box.width ? (clientX - box.left) / box.width : 0;
  };
  const nearest = (p: number) => clamp(Math.round(p * last), 0, last);
  const release = (cancelled: boolean) => {
    if (!drag.current) return;
    const { moved } = drag.current;
    drag.current = null;
    setGrabbed(false);
    animate(swell, 0.55, { duration: reduceMotion ? 0 : UI_MOTION_DURATION.standard });
    if (cancelled) {
      setMoving(null);
      return;
    }
    // A flick carries to the level it was heading for, never further than one.
    const here = position.get();
    const carried = moved ? clamp(position.getVelocity() * 0.06, -0.6 / last, 0.6 / last) : 0;
    commit(moved ? nearest(here + carried) : (moving ?? nearest(here)));
  };

  const current = levels[index];
  return (
    <div>
      <div className="flex h-6 items-center gap-1 px-1">
        <span className="text-caption text-muted-foreground">{label}</span>
        <span className="relative ml-auto flex min-w-0 items-center overflow-hidden text-label font-medium text-foreground">
          <AnimatePresence initial={false} mode="popLayout">
            <motion.span
              key={current?.value ?? ""}
              className={cn("truncate", !current && "font-normal text-muted-foreground")}
              initial={reduceMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduceMotion ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: -6 }}
              transition={{ duration: UI_MOTION_DURATION.fast, ease: UI_EASE_OUT }}
            >
              {current?.label ?? unsetLabel}
            </motion.span>
          </AnimatePresence>
        </span>
        {action}
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={stop}
        aria-valuetext={current?.label ?? unsetLabel}
        className="group/effort relative cursor-grab touch-none rounded-md px-1 pt-2 pb-1 outline-none select-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
        onKeyDown={(e) => {
          const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
          const next =
            e.key === "Home" ? 0 : e.key === "End" ? last : step ? clamp(stop + step, 0, last) : null;
          if (next === null) return;
          e.preventDefault();
          e.stopPropagation();
          setMoving(next);
          commit(next, KEY_COMMIT_MS);
        }}
        onPointerDown={(e) => {
          if (e.button !== 0 || drag.current) return;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          const at = pointerAt(e.clientX);
          const here = position.get();
          // Taken by the handle, it keeps the distance to the pointer. Pressed
          // elsewhere, the handle comes to the pointer.
          const onHandle = Math.abs(at - here) < 0.05;
          drag.current = { offset: onHandle ? here - at : 0, moved: false };
          setGrabbed(true);
          setMoving(nearest(onHandle ? here : at));
          if (onHandle) position.stop();
          else settle(nearest(at) / last);
          animate(swell, 1, { duration: reduceMotion ? 0 : UI_MOTION_DURATION.fast });
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          const raw = pointerAt(e.clientX) + drag.current.offset;
          const inside = clamp(raw, 0, 1);
          if (!drag.current.moved && Math.abs(raw - position.get()) < 0.012) return;
          drag.current.moved = true;
          position.set(inside + clamp((raw - inside) * 0.15, -PULL, PULL));
          const next = nearest(inside);
          setMoving((level) => (level === next ? level : next));
        }}
        onPointerUp={() => release(false)}
        onPointerCancel={() => release(true)}
      >
        <div ref={trackRef} className="relative h-11">
          <div ref={barsRef} aria-hidden className="absolute -inset-x-px inset-y-0 flex justify-between overflow-hidden">
            {Array.from({ length: BARS }, (_, i) => (
              <span
                key={i}
                style={{ "--lit": `${Math.round(45 + (55 * i) / (BARS - 1))}%` } as React.CSSProperties}
                className="h-full w-0.5 rounded-t-full bg-foreground/15 transition-colors duration-150 will-change-transform data-on:bg-[color-mix(in_oklab,var(--brand)_var(--lit),transparent)] motion-reduce:transition-none"
              />
            ))}
          </div>
          <motion.div aria-hidden style={{ x: handleX }} className="pointer-events-none absolute inset-0">
            <span
              className={cn(
                "absolute -top-1 -bottom-1 left-0 w-1 -translate-x-1/2 rounded-full shadow-surface ring-3 ring-popover transition-[scale,background-color] duration-150 motion-reduce:transition-none",
                grabbed && "scale-y-110",
                lit ? "bg-foreground" : "bg-muted-foreground",
              )}
            />
          </motion.div>
        </div>
        <div aria-hidden className="relative mt-2 h-1">
          {levels.map((level, i) => (
            <span
              key={level.value}
              style={{ left: `${(i / last) * 100}%` }}
              className={cn(
                "absolute size-1 -translate-x-1/2 rounded-full transition-colors duration-150 motion-reduce:transition-none",
                lit && i <= index ? "bg-brand" : "bg-foreground/25",
              )}
            />
          ))}
        </div>
      </div>
      <div aria-hidden className="mt-0.5 flex justify-between px-1 text-micro text-faint-foreground">
        <span>{startLabel}</span>
        <span>{endLabel}</span>
      </div>
    </div>
  );
}
