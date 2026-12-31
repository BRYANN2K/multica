"use client";

/**
 * The work moving on the lines: small squares that drift along them, a wave
 * when a run starts or fails, and a square that travels when a task changes
 * step. Only the visible part is painted; hidden or with reduced motion, it
 * holds still.
 */

import { useEffect, useRef } from "react";
import { useReducedMotion } from "@multica/core/appearance";
import type { LayoutRoute, Point } from "./layout";

export interface Wave {
  /** Unique per event. */
  id: string;
  /** Route to run along; without one the square goes straight between the two points. */
  route: string | null;
  from: Point;
  to: Point;
  kind: "travel" | "wave" | "fail";
  hue: number | null;
}

interface Trace {
  points: Point[];
  lengths: number[];
  total: number;
}

export function traceOf(points: readonly Point[]): Trace {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) {
    lengths.push(lengths[i - 1]! + Math.abs(points[i]![0] - points[i - 1]![0]) + Math.abs(points[i]![1] - points[i - 1]![1]));
  }
  return { points: [...points], lengths, total: lengths[lengths.length - 1] ?? 0 };
}

/** Position and direction at a distance along a trace. */
export function pointAt(trace: Trace, distance: number): [number, number, number, number] {
  const { points, lengths } = trace;
  let i = 1;
  while (i < points.length - 1 && lengths[i]! < distance) i++;
  const a = points[i - 1] ?? [0, 0];
  const b = points[i] ?? a;
  const length = lengths[i]! - lengths[i - 1]! || 1;
  const t = Math.max(0, Math.min(1, (distance - lengths[i - 1]!) / length));
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (b[0] - a[0]) / length, (b[1] - a[1]) / length];
}

/** The lines and what moves on them: the quiet steel blue of the matter behind. */
export const LINE_INK = "text-[color-mix(in_oklab,var(--info)_45%,var(--muted-foreground))]";

const MAX_PARTICLES = 1400;
const SPACING = 7;
const SPEED = 24;
const DURATION = { travel: 900, wave: 1100, fail: 1100 };

/** A fixed pseudo-random sequence: the same lines always look the same. */
function sequence(seed: number) {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

export function FlowCanvas({
  routes,
  dim,
  waves,
  width,
  height,
  scroller,
}: {
  routes: readonly LayoutRoute[];
  /** Opacity of a route, 0 to 1. */
  dim: (route: LayoutRoute) => number;
  waves: readonly Wave[];
  width: number;
  height: number;
  /** The element that scrolls, to paint only what shows. */
  scroller: React.RefObject<HTMLElement | null>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const calm = useReducedMotion();
  const live = useRef<{ id: string; wave: Wave; started: number; trace: Trace }[]>([]);
  const heard = useRef(new Set<string>());

  useEffect(() => {
    for (const wave of waves) {
      if (heard.current.has(wave.id)) continue;
      heard.current.add(wave.id);
      if (calm) continue;
      const route = routes.find((r) => r.id === wave.route);
      live.current.push({ id: wave.id, wave, started: performance.now(), trace: traceOf(route ? route.points : [wave.from, wave.to]) });
    }
  }, [waves, routes, calm]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || typeof requestAnimationFrame === "undefined") return;
    const random = sequence(7);
    const traces = routes.map((route) => ({ route, trace: traceOf(route.points), alpha: dim(route) }));
    const length = traces.reduce((sum, t) => sum + t.trace.total, 0);
    const spacing = Math.max(SPACING, length / MAX_PARTICLES);
    const particles = traces.map(({ trace }) =>
      Array.from({ length: Math.floor(trace.total / spacing) }, () => [random() * trace.total, (random() + random() + random() - 1.5) * 3.5, random(), 0.6 + random() * 0.8] as const),
    );
    let frame = 0;
    let last = 0;
    const draw = (now: number) => {
      const parent = scroller.current;
      const view = parent?.clientHeight || height;
      const offset = parent ? Math.max(0, parent.getBoundingClientRect().top - (canvas.parentElement?.getBoundingClientRect().top ?? 0)) : 0;
      const shown = Math.min(height, view);
      const top = Math.max(0, Math.min(offset, height - shown));
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(shown * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(shown * ratio);
        canvas.style.height = `${shown}px`;
      }
      canvas.style.transform = `translateY(${top}px)`;
      context.setTransform(ratio, 0, 0, ratio, 0, -top * ratio);
      context.clearRect(0, top, width, shown);
      const color = getComputedStyle(canvas).color;
      context.fillStyle = color;
      const time = calm ? 0 : now / 1000;
      traces.forEach(({ trace, alpha }, i) => {
        if (trace.total === 0 || alpha <= 0) return;
        for (const [at, off, k, speed] of particles[i]!) {
          const distance = (at + time * SPEED * speed) % trace.total;
          const [x, y, dx, dy] = pointAt(trace, distance);
          if (y < top - 12 || y > top + shown + 12) continue;
          const fade = Math.min(1, distance / 14, (trace.total - distance) / 14);
          const size = k > 0.86 ? 4 : k > 0.5 ? 3 : 2;
          context.globalAlpha = (0.12 + 0.4 * k * k) * fade * alpha;
          context.fillRect(Math.round((x - dy * off) / 2) * 2 - size / 2, Math.round((y + dx * off) / 2) * 2 - size / 2, size, size);
        }
      });
      live.current = live.current.filter(({ wave, started, trace }) => {
        const progress = (now - started) / DURATION[wave.kind];
        if (progress >= 1) return false;
        const eased = progress < 0.5 ? 2 * progress * progress : 1 - (2 - 2 * progress) ** 2 / 2;
        const head = eased * trace.total;
        context.fillStyle = wave.kind === "fail" ? getComputedStyle(canvas).getPropertyValue("--destructive") : wave.hue === null ? color : `oklch(0.7 0.14 ${wave.hue})`;
        if (wave.kind === "travel") {
          const [x, y] = pointAt(trace, head);
          context.globalAlpha = 1;
          context.fillRect(x - 4, y - 4, 8, 8);
          for (let i = 1; i < 7; i++) {
            const [tx, ty] = pointAt(trace, Math.max(0, head - i * 9));
            context.globalAlpha = 0.6 - i * 0.08;
            context.fillRect(tx - 2, ty - 2, 4, 4);
          }
        } else {
          const spread = sequence(wave.id.length * 31 + 5);
          for (let i = 0; i < 60; i++) {
            const behind = spread() * 70;
            const off = (spread() + spread() - 1) * 8;
            const distance = head - behind;
            if (distance < 0) continue;
            const [x, y, dx, dy] = pointAt(trace, distance);
            context.globalAlpha = (1 - behind / 70) * 0.9;
            context.fillRect(x - dy * off - 1.5, y + dx * off - 1.5, 3, 3);
          }
        }
        context.fillStyle = color;
        return true;
      });
      context.globalAlpha = 1;
    };
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      if (document.hidden || now - last < 33) return;
      last = now;
      draw(now);
    };
    if (calm) {
      draw(0);
      const redraw = () => draw(0);
      const parent = scroller.current;
      parent?.addEventListener("scroll", redraw, { passive: true });
      return () => parent?.removeEventListener("scroll", redraw);
    }
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [routes, dim, width, height, calm, scroller]);

  return <canvas ref={canvasRef} aria-hidden className={`pointer-events-none absolute top-0 left-0 ${LINE_INK}`} style={{ width }} />;
}
