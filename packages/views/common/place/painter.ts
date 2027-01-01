/**
 * Draws the place from what it is told: the ground of the pane, the points and
 * their light. Nothing here touches the document, so it runs in a worker, where
 * a busy page cannot stop it, and on the page where a worker cannot draw.
 *
 * It draws at most thirty times a second, sixty only through an arrival, a
 * change of body or a dive, nothing while unseen, and, still, only when told
 * something.
 */

import type { PlaceBeat, PlaceSpot } from "@multica/core/window";
import { drawGlow } from "./glow";
import type { Box, Mask } from "./mask";
import { Renderer, type Pane } from "./renderer";
import { Simulation, type Area, type SimInput } from "./simulation";

/** Time between two frames, at least: a little under 30 and 60 per second. */
const CALM_MS = 32;
const FAST_MS = 14;
/** The first part of a dive says whether this machine can draw it. */
const PACE_MS = 300;
/** Frames this far apart, most of the time, make a dive not worth showing. */
const LATE_MS = 40;
/** How often the page is asked where the answer is, until it says. */
const ASK_MS = 100;

/** How long a new calm-field mask takes to blend in smoothly. */
const MASK_BLEND_S = 0.18;

export type Surface = HTMLCanvasElement | OffscreenCanvas;

export interface Canvases {
  ground: Surface;
  points: Surface;
  glow: Surface;
}

export type ToPainter =
  | { type: "size"; width: number; height: number; ratio: number }
  | { type: "input"; input: SimInput }
  /** Where the pane stands, its color, and what is read over it (absent: unchanged). */
  | { type: "layout"; page: Box | null; radius: number; ground: string; mask: Mask | null }
  /** Live scroll offset of the readable content: shifts the calm field on GPU without DOM reads. */
  | { type: "scroll"; dx: number; dy: number; active: boolean }
  | { type: "beat"; beat: PlaceBeat }
  | { type: "pointer"; x: number; y: number }
  | { type: "seen"; seen: boolean }
  /** The message is leaving: move now, the page will say the rest. */
  | { type: "dive" }
  /** The page is too slow for a crossing: fade instead. */
  | { type: "skip" }
  | { type: "landing"; spot: PlaceSpot };

export type FromPainter =
  /** A frame is on the canvases, or they no longer hold one. */
  | { type: "shown"; shown: boolean }
  | { type: "failed" }
  /** Where does the first answer show? */
  | { type: "land" }
  /** The dive came too slowly and was given up. */
  | { type: "slow" };

export interface Painter {
  send(message: ToPainter): void;
  dispose(): void;
}

const context2d = (surface: Surface) =>
  surface.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;

/** Null without WebGL2: the ground of the page then shows alone. */
export function createPainter(canvases: Canvases, still: boolean, post: (message: FromPainter) => void): Painter | null {
  const { points } = canvases;
  const gl = points.getContext("webgl2", { alpha: true, antialias: false, premultipliedAlpha: true }) as WebGL2RenderingContext | null;
  let renderer: Renderer | null = null;
  if (gl) {
    try {
      renderer = new Renderer(gl);
    } catch (error) {
      console.warn(error);
    }
  }
  if (!gl || !renderer) {
    post({ type: "failed" });
    return null;
  }

  const ground = context2d(canvases.ground);
  const glow = context2d(canvases.glow);
  const simulation = new Simulation(still);
  let input: SimInput | null = null;
  let layout: { page: Box | null; radius: number; ground: string } = { page: null, radius: 0, ground: "" };
  let mask: Mask | null = null;
  let scrollOffset = { x: 0, y: 0 };
  let scrolling = false;
  let maskBlend = 1;
  let width = 0;
  let height = 0;
  let ratio = 1;
  let request = 0;
  let last = 0;
  let seen = true;
  let lost = false;
  let shown = false;
  let painted = "";
  let asked = -Infinity;
  /** Time between the frames of the dive under way, while it is being judged. */
  let pace: number[] | null = null;
  let paced = 0;

  const areaOf = (): Area => {
    const page = layout.page ?? { left: 0, top: 0, right: width, bottom: height };
    const room = input?.home?.room;
    const left = room ? room.left : page.left;
    const right = room ? room.right : page.right;
    return { x: left, y: page.top, width: Math.max(1, right - left), height: Math.max(1, page.bottom - page.top) };
  };

  /** At rest the place shows in its pane; diving, it takes the whole window. */
  const paneOf = (): Pane | null => {
    const page = layout.page;
    if (!page) return null;
    const open = simulation.open;
    const shut = 1 - open;
    const x = page.left * shut;
    const y = page.top * shut;
    return {
      x,
      y,
      width: width - x - (width - page.right) * shut,
      height: height - y - (height - page.bottom) * shut,
      radius: layout.radius * shut,
    };
  };

  const paintGround = (pane: Pane | null) => {
    if (!ground) return;
    const next = pane && layout.ground ? `${[pane.x, pane.y, pane.width, pane.height, pane.radius].map((v) => v.toFixed(1)).join()},${layout.ground},${width},${height},${ratio}` : "";
    if (next === painted) return;
    painted = next;
    ground.setTransform(ratio, 0, 0, ratio, 0, 0);
    ground.clearRect(0, 0, width, height);
    if (!next || !pane) return;
    ground.fillStyle = layout.ground;
    ground.beginPath();
    ground.roundRect(pane.x, pane.y, pane.width, pane.height, pane.radius);
    ground.fill();
  };

  const draw = () => {
    if (!width || !height || lost || !input) return;
    simulation.resize(width, height, areaOf());
    if (!simulation.diving) asked = -Infinity;
    else if (simulation.wantsLanding && performance.now() - asked > ASK_MS) {
      asked = performance.now();
      post({ type: "land" });
    }
    const frame = simulation.frame();
    if (simulation.body.moved) {
      renderer!.setBody(simulation.body.points);
      simulation.body.moved = false;
    }
    const pane = paneOf();
    paintGround(pane);
    renderer!.draw(frame, ratio, pane);
    if (glow) drawGlow(glow, points, frame, width, height, pane);
    if (!shown) post({ type: "shown", shown: (shown = true) });
  };

  /** Gives up a dive whose frames come too far apart. */
  const judge = (interval: number) => {
    if (!pace) return;
    pace.push(interval);
    paced += interval;
    if (paced < PACE_MS) return;
    const median = [...pace].sort((a, b) => a - b)[Math.floor(pace.length / 2)]!;
    pace = null;
    if (median <= LATE_MS) return;
    simulation.skip();
    post({ type: "slow" });
  };

  const tick = (time: number) => {
    request = 0;
    if (!seen || lost) return;
    const interval = last ? time - last : 1000 / 30;
    const smooth = simulation.fast || scrolling || maskBlend < 1;
    if (interval < (smooth ? FAST_MS : CALM_MS)) return schedule();
    // The first frame after a dive began still carries the calm before it.
    if (last) judge(interval);
    last = time;
    const dt = interval / 1000;
    if (maskBlend < 1) {
      maskBlend = Math.min(1, maskBlend + dt / MASK_BLEND_S);
      renderer!.setMaskBlend?.(maskBlend);
    }
    simulation.step(dt);
    draw();
    schedule();
  };
  function schedule(): void {
    if (still) return;
    if (!request && seen && !lost) request = requestAnimationFrame(tick);
  }
  const halt = () => {
    cancelAnimationFrame(request);
    request = 0;
    last = 0;
  };

  /** Draws now: what changed must not wait, and a still picture has no loop. */
  const redraw = () => {
    if (!seen) return;
    simulation.step(0);
    draw();
  };

  const onLost = (event: Event) => {
    event.preventDefault();
    lost = true;
    shown = false;
    halt();
    post({ type: "shown", shown: false });
  };
  const onRestored = () => {
    // Everything on the GPU went with the context.
    try {
      renderer = new Renderer(gl);
    } catch (error) {
      console.warn(error);
      return;
    }
    lost = false;
    painted = "";
    if (mask) renderer.setMask(mask);
    simulation.body.moved = true;
    redraw();
    schedule();
  };
  points.addEventListener("webglcontextlost", onLost);
  points.addEventListener("webglcontextrestored", onRestored);

  return {
    send(message) {
      switch (message.type) {
        case "size": {
          ({ width, height, ratio } = message);
          for (const surface of [canvases.ground, points]) {
            surface.width = Math.round(width * ratio);
            surface.height = Math.round(height * ratio);
          }
          painted = "";
          // A resized canvas is blank: fill it before it is painted.
          redraw();
          schedule();
          return;
        }
        case "input": {
          input = message.input;
          simulation.update(input);
          if (still) redraw();
          else {
            // The clock does not move: a new screen is placed before it is painted.
            if (seen && !request) draw();
            schedule();
          }
          return;
        }
        case "layout": {
          layout = message;
          if (message.mask) {
            const hadMask = mask !== null;
            mask = message.mask;
            renderer!.setMask(mask, scrollOffset);
            scrollOffset = { x: 0, y: 0 };
            maskBlend = still || !hadMask ? 1 : 0;
            renderer!.setMaskBlend?.(maskBlend);
          }
          if (still) redraw();
          else schedule();
          return;
        }
        case "scroll": {
          scrolling = message.active;
          scrollOffset = { x: message.dx, y: message.dy };
          renderer!.setScroll?.(message.dx, message.dy);
          if (still) redraw();
          else schedule();
          return;
        }
        case "beat":
          simulation.beat(message.beat);
          return;
        case "pointer":
          simulation.pointer(message.x, message.y);
          return;
        case "seen": {
          if (message.seen === seen) return;
          seen = message.seen;
          if (!seen) return halt();
          redraw();
          schedule();
          return;
        }
        case "dive": {
          simulation.takeOff();
          if (!simulation.diving) return;
          pace = [];
          paced = 0;
          last = 0;
          schedule();
          return;
        }
        case "skip": {
          pace = null;
          simulation.skip();
          schedule();
          return;
        }
        case "landing":
          simulation.landing(message.spot);
      }
    },
    dispose() {
      lost = true;
      halt();
      points.removeEventListener("webglcontextlost", onLost);
      points.removeEventListener("webglcontextrestored", onRestored);
      renderer?.dispose();
      // Frees the context now: a browser keeps only a few of them.
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
