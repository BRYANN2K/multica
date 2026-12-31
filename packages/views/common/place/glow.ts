/** The halo and the bloom, on a quarter-size canvas laid over the points. */

import type { Pane } from "./renderer";
import type { Frame } from "./simulation";

/** `source` is the canvas just drawn: its light bleeds, in the dark. */
export function drawGlow(
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  source: CanvasImageSource,
  frame: Frame,
  width: number,
  height: number,
  pane: Pane | null = null,
): void {
  const w = Math.round(width / 4);
  const h = Math.round(height / 4);
  const canvas = context.canvas;
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  context.reset();
  context.clearRect(0, 0, w, h);
  const { color, paper, effort, near, flash, flashAt, pulse, show } = frame.glow;
  if (!show || !w || !h) return;
  const rgb = color.map((v) => Math.round(v * 255)).join();
  if (pane) {
    context.beginPath();
    context.roundRect(pane.x / 4, pane.y / 4, pane.width / 4, pane.height / 4, pane.radius / 4);
    context.clip();
  }

  if (!paper) {
    context.globalAlpha = 0.85;
    context.filter = "blur(5px) saturate(1.35)";
    context.drawImage(source, 0, 0, w, h);
    context.filter = "none";
    context.globalAlpha = 1;
  }

  context.globalCompositeOperation = "lighter";
  const orb = frame.orb;
  if (orb && orb.r > 1) {
    const x = orb.x / 4;
    const y = orb.y / 4;
    const r = Math.min(w, orb.r / 4);
    const intensity = orb.alpha * (1 - 0.45 * near) * (paper ? 0.32 : 0.34 + 0.3 * effort) * (1 + pulse);
    const halo = context.createRadialGradient(x, y, 0, x, y, r * 3.4 + 10);
    halo.addColorStop(0, `rgba(${rgb},${intensity})`);
    halo.addColorStop(0.3, `rgba(${rgb},${intensity * 0.42})`);
    halo.addColorStop(0.62, `rgba(${rgb},${intensity * 0.12})`);
    halo.addColorStop(1, `rgba(${rgb},0)`);
    context.fillStyle = halo;
    context.fillRect(0, 0, w, h);
    const core = context.createRadialGradient(x, y, 0, x, y, Math.max(3, r * 0.34));
    core.addColorStop(0, paper ? `rgba(${rgb},${0.8 * orb.alpha})` : `rgba(255,250,255,${0.95 * orb.alpha})`);
    core.addColorStop(0.35, `rgba(${rgb},${0.6 * orb.alpha})`);
    core.addColorStop(1, `rgba(${rgb},0)`);
    context.fillStyle = core;
    context.fillRect(0, 0, w, h);
  }

  // Out of the light: a burst from its heart, never a flat veil.
  if (flash > 0.01) {
    const x = flashAt[0] / 4;
    const y = flashAt[1] / 4;
    const burst = context.createRadialGradient(x, y, 0, x, y, Math.max(w, h) * (0.18 + 0.62 * flash));
    burst.addColorStop(0, paper ? `rgba(${rgb},${0.7 * flash})` : `rgba(255,250,255,${0.95 * flash})`);
    burst.addColorStop(0.18, `rgba(${rgb},${0.8 * flash})`);
    burst.addColorStop(0.5, `rgba(${rgb},${0.22 * flash})`);
    burst.addColorStop(1, `rgba(${rgb},0)`);
    context.fillStyle = burst;
    context.fillRect(0, 0, w, h);
  }
  context.globalCompositeOperation = "source-over";
}
