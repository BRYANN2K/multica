"use client";

import { useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import { AnimatePresence, animate, motion, useMotionValue, useTransform } from "motion/react";
import { useReducedMotion } from "@multica/core/appearance";
import type { RuntimeModelThinkingLevel } from "@multica/core/types";
import { UI_EASE_OUT, UI_MOTION_DURATION, UI_SPRING_SNAPPY } from "@multica/ui/lib/motion";
import { cn } from "@multica/ui/lib/utils";
import { ConstructCanvas, MORPH_MS } from "./construct-canvas";

/** Kept free on both sides of the track, so the plane never leaves the stage. */
const STAGE_INSET = 26;
/** How far a drag may pull the handle past an end, as a share of the track. */
const PULL = 0.02;
/** Arrow keys walk several levels in a row: only the one they stop on is saved. */
const KEY_COMMIT_MS = 450;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export interface EffortSliderHandle {
  /** One level up or down, as the arrow keys do. */
  step: (by: 1 | -1) => void;
}

/**
 * The model as a body, and how hard it thinks as a plane to drag through it:
 * what the plane has crossed wakes, opens and joins up. It follows the pointer
 * exactly and settles on a level when released.
 *
 * `value` outside `levels` means no level is set: the plane rests, unlit, on
 * `restingLevel` and the caller names that state with `unsetLabel`.
 *
 * A model with fewer than two levels has nothing to set: the plane runs to the
 * end, the handle fades and `noneLabel` says so. It is the same body in the
 * same place, so going from one kind of model to the other is one movement.
 */
export function EffortSlider({
  model,
  title,
  levels,
  value,
  restingLevel,
  label,
  unsetLabel,
  startLabel,
  endLabel,
  noneLabel,
  action,
  handleRef,
  onChange,
  compact = false,
}: {
  /** The id of the model on stage. */
  model: string;
  title: ReactNode;
  levels: RuntimeModelThinkingLevel[];
  value: string;
  restingLevel?: string;
  label: string;
  unsetLabel: string;
  startLabel: string;
  endLabel: string;
  /** Said under a model that sets its own effort. */
  noneLabel?: string;
  /** Beside the level, e.g. the way back to no level. */
  action?: ReactNode;
  handleRef?: Ref<EffortSliderHandle>;
  onChange: (value: string) => void;
  /** A beam of 88 px for a panel with little height. */
  compact?: boolean;
}) {
  const reduceMotion = useReducedMotion();
  const settable = levels.length > 1;
  // The last scale shown fades where it stood when a model has none.
  const [scale, setScale] = useState(levels);
  if (settable && scale !== levels) setScale(levels);
  const last = Math.max(1, levels.length - 1);
  const saved = levels.findIndex((level) => level.value === value);
  // The level under the handle while a drag or the arrow keys are moving it.
  const [moving, setMoving] = useState<number | null>(null);
  const [grabbed, setGrabbed] = useState(false);
  const index = moving ?? saved;
  const resting = levels.findIndex((level) => level.value === restingLevel);
  const stop = index >= 0 ? index : resting >= 0 ? resting : Math.floor(last / 2);

  const goal = settable ? stop / last : 1;
  const position = useMotionValue(goal);
  const swell = useMotionValue(0);
  const wave = useMotionValue(-1);
  const handleX = useTransform(position, (p) => `${p * 100}%`);
  const trackRef = useRef<HTMLDivElement>(null);
  const lit = !settable || index >= 0;

  const settle = useCallback(
    (to: number) => {
      if (reduceMotion) position.set(to);
      // The spring picks up the speed the pointer left the handle with.
      else animate(position, to, UI_SPRING_SNAPPY);
    },
    [position, reduceMotion],
  );
  const staged = useRef(model);
  useEffect(() => {
    if (grabbed) return;
    if (staged.current === model || reduceMotion) settle(goal);
    // Another model: the plane goes with the body, which takes its time.
    else animate(position, goal, { duration: MORPH_MS / 1000, ease: UI_EASE_OUT });
    staged.current = model;
  }, [goal, grabbed, model, position, reduceMotion, settle]);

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
      animate(wave, 1.2, { duration: 0.9, ease: UI_EASE_OUT });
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

  const walk = (to: number) => {
    if (!settable) return;
    const next = clamp(to, 0, last);
    setMoving(next);
    commit(next, KEY_COMMIT_MS);
  };
  useImperativeHandle(handleRef, () => ({ step: (by) => walk(stop + by) }));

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
    animate(swell, 0, { duration: reduceMotion ? 0 : UI_MOTION_DURATION.standard });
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
  const said = settable ? (current?.label ?? unsetLabel) : "";
  const fades = "transition-opacity duration-260 ease-ui-out motion-reduce:transition-none";
  return (
    <div data-slot="effort" data-lit={lit || undefined} data-settable={settable || undefined} className="relative">
      <div className={cn("pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start gap-3 px-4", compact ? "pt-0.5" : "pt-3")}>
        {title}
        <span className="relative ml-auto flex h-6 max-w-1/2 shrink-0 items-center overflow-hidden text-body font-medium text-foreground">
          <AnimatePresence initial={false} mode="popLayout">
            <motion.span
              key={settable ? (current?.value ?? "") : "none"}
              className={cn("truncate", !current && "font-normal text-muted-foreground")}
              initial={reduceMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduceMotion ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: -8 }}
              transition={{ duration: UI_MOTION_DURATION.fast, ease: UI_EASE_OUT }}
            >
              {said}
            </motion.span>
          </AnimatePresence>
        </span>
        {action ? <span className="pointer-events-auto -ml-2 flex h-6 items-center">{action}</span> : null}
      </div>
      <div
        {...(settable && {
          role: "slider",
          tabIndex: 0,
          "aria-label": label,
          "aria-valuemin": 0,
          "aria-valuemax": last,
          "aria-valuenow": stop,
          "aria-valuetext": said,
        })}
        className={cn(
          "group/effort relative outline-none select-none",
          settable &&
            "cursor-grab touch-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:cursor-grabbing",
          compact ? "pt-6 pb-1" : "pt-9 pb-2",
        )}
        onKeyDown={(e) => {
          const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
          const next =
            e.key === "Home" ? 0 : e.key === "End" ? last : step ? stop + step : null;
          if (next === null) return;
          e.preventDefault();
          e.stopPropagation();
          walk(next);
        }}
        onPointerDown={(e) => {
          if (!settable || e.button !== 0 || drag.current) return;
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
        <ConstructCanvas model={model} position={position} swell={swell} wave={wave} lit={lit} inset={STAGE_INSET} className={compact ? "h-22" : "h-40"} />
        <div
          ref={trackRef}
          style={{ insetInline: STAGE_INSET }}
          className={cn("pointer-events-none absolute inset-y-0", fades, !settable && "opacity-0")}
        >
          <motion.div aria-hidden style={{ x: handleX }} className={cn("absolute inset-x-0", compact ? "top-8 bottom-6" : "top-11 bottom-9")}>
            <span
              className={cn(
                "absolute inset-y-0 left-0 w-px -translate-x-1/2 bg-linear-to-b from-transparent to-foreground/70 transition-opacity duration-150 motion-reduce:transition-none",
                !lit && "opacity-40",
              )}
            />
            <span
              className={cn(
                "absolute -bottom-1.5 left-0 h-4 w-1.5 -translate-x-1/2 rounded-full ring-3 ring-popover transition-[scale,background-color] duration-150 ease-ui-out motion-reduce:transition-none",
                grabbed ? "scale-125" : "group-hover/effort:scale-110",
                lit ? "bg-foreground" : "bg-muted-foreground",
              )}
            />
          </motion.div>
          <div aria-hidden className={cn("absolute inset-x-0 h-px bg-foreground/12", compact ? "bottom-6" : "bottom-9")}>
            {scale.map((level, i) => (
              <span
                key={level.value}
                style={{ left: `${(i / Math.max(1, scale.length - 1)) * 100}%` }}
                className={cn(
                  "absolute top-1/2 size-1 -translate-1/2 rounded-full transition-colors duration-150 motion-reduce:transition-none",
                  settable && lit && i <= index ? "bg-foreground" : "bg-faint-foreground",
                )}
              />
            ))}
          </div>
        </div>
        <div className={cn("grid px-4 text-micro text-muted-foreground *:col-start-1 *:row-start-1", compact ? "pt-2" : "pt-4")}>
          {/* One leaves before the other comes: they share the line. */}
          <div aria-hidden className={cn("flex justify-between", fades, settable ? "delay-100" : "opacity-0 duration-100")}>
            <span>{startLabel}</span>
            <span>{endLabel}</span>
          </div>
          <p aria-hidden={settable} className={cn(fades, settable ? "opacity-0 duration-100" : "delay-100")}>
            {noneLabel}
          </p>
        </div>
      </div>
    </div>
  );
}
