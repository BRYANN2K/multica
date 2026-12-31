"use client";

import { useEffect, useRef } from "react";
import type { MotionValue } from "motion/react";
import { useReducedMotion } from "@multica/core/appearance";
import { cn } from "@multica/ui/lib/utils";
import { CONSTRUCT_POINTS, constructShape } from "./construct-shape";

/** How long one body takes to become another. The menu can be used meanwhile. */
export const MORPH_MS = 620;
/** The far end starts this much later, so the change runs along the body. */
const MORPH_SPREAD = 0.45;
const COLORS = 28;
/** The body goes a little past both ends of the track: the lowest effort still wakes some of it. */
const PAST_START = 0.065;
const PAST_END = 0.03;
const MAX_DPR = 2;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const smooth = (value: number) => value * value * (3 - 2 * value);
const easeOut = (value: number) => 1 - (1 - value) ** 3;

export interface ConstructCanvasProps {
  /** The model: its name alone makes the body. */
  model: string;
  /** Where the effort stands, 0 to 1 along the track. What is before it is awake. */
  position: MotionValue<number>;
  /** How far the body opens under the hand, 0 to 1. */
  swell: MotionValue<number>;
  /** A front that runs along the body once. Below 0 there is none. */
  wave: MotionValue<number>;
  /** Off, no effort is set: the body rests, without color. */
  lit: boolean;
  /** Space left on each side of the track, in pixels. */
  inset: number;
  className?: string;
}

/**
 * The model as a body of light, seen from the side and turning on its axis.
 * The effort is a plane that crosses it: before the plane it is open, joined
 * and colored; after it, a trace. Purely visual, so hidden from screen readers.
 */
export function ConstructCanvas({ model, position, swell, wave, lit, inset, className }: ConstructCanvasProps) {
  const reduceMotion = useReducedMotion();
  const ref = useRef<HTMLCanvasElement>(null);
  const target = useRef({ model, lit });
  const wake = useRef<() => void>(() => {});
  useEffect(() => {
    target.current = { model, lit };
    wake.current();
  }, [model, lit]);

  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;

    const count = CONSTRUCT_POINTS;
    let shape = constructShape(target.current.model);
    let shown = target.current.model;
    const from = Float32Array.from(shape.points);
    const now = Float32Array.from(shape.points);
    const screen = new Float32Array(count * 4);
    let morph = 1;
    let glow = target.current.lit ? 1 : 0;
    let angle = 0.6;
    let width = 0;
    let height = 0;
    let colors: string[] = [];
    let trace = "";
    let additive = false;

    const readColors = () => {
      const style = getComputedStyle(canvas);
      const [cold, warm, hot] = ["cold", "warm", "hot"].map((name) => style.getPropertyValue(`--construct-${name}`).trim());
      trace = style.getPropertyValue("--construct-trace").trim();
      additive = document.documentElement.classList.contains("dark");
      colors = Array.from({ length: COLORS }, (_, i) => {
        const at = (i / (COLORS - 1)) * 2;
        return at < 1
          ? `color-mix(in oklab, ${warm} ${Math.round(at * 100)}%, ${cold})`
          : `color-mix(in oklab, ${hot} ${Math.round((at - 1) * 100)}%, ${warm})`;
      });
    };
    const resize = () => {
      const ratio = Math.min(MAX_DPR, window.devicePixelRatio || 1);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
    };

    const draw = (elapsed: number) => {
      const wanted = target.current;
      if (wanted.model !== shown) {
        // Taken where it is: a body can change its mind halfway.
        from.set(now);
        shape = constructShape(wanted.model);
        shown = wanted.model;
        morph = reduceMotion ? 1 : 0;
      }
      morph = Math.min(1, morph + elapsed / MORPH_MS);
      glow += ((wanted.lit ? 1 : 0) - glow) * (reduceMotion ? 1 : Math.min(1, elapsed / 90));

      const p = position.get();
      const open = swell.get();
      const front = wave.get();
      if (!reduceMotion) angle += (elapsed / 1000) * (0.22 + 0.7 * p * p * glow);
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const track = width - inset * 2;
      const start = inset - track * PAST_START;
      const span = track * (1 + PAST_START + PAST_END);
      const plane = inset + p * track;
      const tall = height * 0.43;
      // Close to the top the whole body burns.
      const burn = smooth(clamp01((p - 0.8) / 0.2)) * glow;

      for (let i = 0; i < count; i++) {
        const k = i * 3;
        const along = i / count;
        const t = morph === 1 ? 1 : easeOut(clamp01((morph * (1 + MORPH_SPREAD) - along * MORPH_SPREAD)));
        // Halfway, a point leaves the body before it finds its new place.
        const loose = morph === 1 ? 0 : Math.sin(t * Math.PI) * 0.22 * Math.sin(i * 12.9898);
        now[k] = from[k]! + (shape.points[k]! - from[k]!) * t;
        now[k + 1] = (from[k + 1]! + (shape.points[k + 1]! - from[k + 1]!) * t) * (1 + loose);
        now[k + 2] = (from[k + 2]! + (shape.points[k + 2]! - from[k + 2]!) * t) * (1 + loose);

        const x = start + ((now[k]! + 1) / 2) * span;
        const before = smooth(clamp01((plane - x) / 26 + 0.5)) * glow;
        const near = Math.exp(-(((x - plane) / 30) ** 2));
        const passing = front < -0.1 ? 0 : Math.exp(-((((x - inset) / track - front) / 0.1) ** 2));
        const size = 0.6 + 0.24 * before + 0.12 * p * before + 0.05 * burn + 0.2 * near * open + 0.22 * passing;
        const y = (now[k + 1]! * cos - now[k + 2]! * sin) * size;
        const z = (now[k + 1]! * sin + now[k + 2]! * cos) * size;
        const s = i * 4;
        screen[s] = x + z * 5;
        screen[s + 1] = height / 2 + y * tall * (1 + z * 0.12);
        screen[s + 2] = z;
        screen[s + 3] = Math.min(1, before + 0.5 * passing);
      }

      context.clearRect(0, 0, width, height);
      context.globalCompositeOperation = "source-over";

      // What is not awake.
      context.fillStyle = trace;
      for (let i = 0; i < count; i++) {
        const s = i * 4;
        if (screen[s + 3]! > 0.96) continue;
        context.globalAlpha = (1 - screen[s + 3]!) * (0.2 + 0.2 * (screen[s + 2]! + 1) * 0.5);
        context.fillRect(screen[s]! - 0.6, screen[s + 1]! - 0.6, 1.2, 1.2);
      }
      if (glow > 0.01) {
        if (additive) context.globalCompositeOperation = "lighter";
        const colorAt = (i: number) => Math.round((i / count) * (COLORS - 1));
        // What is awake is joined, more and more as the effort rises.
        context.lineWidth = 0.7;
        const joined = (0.1 + 0.34 * p) * (morph === 1 ? 1 : morph * morph);
        let ink = -1;
        for (let l = 0; l < shape.links.length; l += 2) {
          const a = shape.links[l]!;
          const b = shape.links[l + 1]!;
          const awake = Math.min(screen[a * 4 + 3]!, screen[b * 4 + 3]!);
          if (awake < 0.05) continue;
          if (colorAt(a) !== ink) context.strokeStyle = colors[(ink = colorAt(a))]!;
          context.globalAlpha = awake * joined * (0.35 + 0.65 * (screen[a * 4 + 2]! + 1) * 0.5);
          context.beginPath();
          context.moveTo(screen[a * 4]!, screen[a * 4 + 1]!);
          context.lineTo(screen[b * 4]!, screen[b * 4 + 1]!);
          context.stroke();
        }
        ink = -1;
        for (let i = 0; i < count; i++) {
          const s = i * 4;
          const awake = screen[s + 3]!;
          if (awake < 0.04) continue;
          if (colorAt(i) !== ink) context.fillStyle = colors[(ink = colorAt(i))]!;
          const depth = (screen[s + 2]! + 1) * 0.5;
          const near = Math.exp(-(((screen[s]! - plane) / 12) ** 2));
          const r = 0.55 + 0.75 * depth + 0.7 * near;
          if (additive && depth > 0.55) {
            context.globalAlpha = awake * (0.05 + 0.09 * burn);
            context.fillRect(screen[s]! - r * 3, screen[s + 1]! - r * 3, r * 6, r * 6);
          }
          context.globalAlpha = awake * Math.min(1, 0.32 + 0.6 * depth + 0.3 * near);
          context.fillRect(screen[s]! - r, screen[s + 1]! - r, r * 2, r * 2);
        }
        // The light of the plane, thrown back on what it woke.
        const reach = 46 + 90 * burn;
        const light = context.createRadialGradient(0, 0, 0, 0, 0, reach);
        const color = colors[Math.round(clamp01(p) * (COLORS - 1))]!;
        light.addColorStop(0, color);
        // Its own color without weight: "transparent" is black, and greys a light page.
        light.addColorStop(1, `oklch(from ${color} l c h / 0)`);
        context.save();
        context.translate(plane, height / 2);
        context.scale(1, (height * 0.5) / reach);
        context.globalAlpha = (0.14 + 0.12 * open + 0.1 * burn) * glow;
        context.fillStyle = light;
        context.fillRect(-reach, -reach, reach * 2, reach * 2);
        context.restore();
      }
      context.globalAlpha = 1;
    };

    let frame = 0;
    let last = 0;
    const tick = (time: number) => {
      const elapsed = last ? Math.min(64, time - last) : 16;
      last = time;
      draw(elapsed);
      frame = reduceMotion ? 0 : requestAnimationFrame(tick);
    };
    const redraw = () => {
      if (!frame) frame = requestAnimationFrame(tick);
    };
    wake.current = redraw;
    readColors();
    resize();
    redraw();
    const sizes = new ResizeObserver(() => {
      resize();
      redraw();
    });
    sizes.observe(canvas);
    const theme = new MutationObserver(() => {
      readColors();
      redraw();
    });
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
    const followed = [position, swell, wave].map((value) => value.on("change", redraw));
    return () => {
      cancelAnimationFrame(frame);
      wake.current = () => {};
      sizes.disconnect();
      theme.disconnect();
      followed.forEach((stop) => stop());
    };
  }, [inset, position, reduceMotion, swell, wave]);

  return <canvas ref={ref} aria-hidden data-slot="construct" className={cn("pointer-events-none block size-full", className)} />;
}
