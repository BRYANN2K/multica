/**
 * The place on a screen: two canvases, the loop, and what keeps them honest.
 * It draws at most thirty times a second, sixty only through an arrival, a
 * change of body or a dive, nothing while unseen, and, still, only when
 * something changes. Without WebGL2, or while the context is lost, the ground
 * under it shows alone.
 */

import type { PlaceBeat } from "@multica/core/window";
import { drawGlow } from "./glow";
import { buildMask, readBoxes, type Box } from "./mask";
import { Renderer } from "./renderer";
import { Simulation, type Area, type SimInput } from "./simulation";

/** Time between two frames, at least: a little under 30 and 60 per second. */
const CALM_MS = 32;
const FAST_MS = 14;
/** How often what is read is measured again. */
const READ_MS = 500;
/** After a scroll, the page is read once it rests. */
const SETTLE_MS = 120;
const MAX_RATIO = 2;

export type PlaceInput = Omit<SimInput, "paper">;

export interface PlaceOptions {
  /** The pane the place shows in at rest, inside the host. Absent: all of the host. */
  page?: () => Element | null;
  /** What is read over the place. */
  read: () => Element | null;
  /** Left out of the reading: the place's own element. */
  self?: Element | null;
  still: boolean;
  /** Whether the place is drawn and moving. */
  onLive?: (live: boolean) => void;
}

export interface Place {
  update(input: PlaceInput): void;
  beat(beat: PlaceBeat): void;
  dispose(): void;
}

const INERT: Place = { update: () => {}, beat: () => {}, dispose: () => {} };

function makeCanvas(host: HTMLElement, slot: string): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.dataset.slot = slot;
  canvas.setAttribute("aria-hidden", "true");
  canvas.className = "pointer-events-none absolute inset-0 block size-full";
  host.append(canvas);
  return canvas;
}

const darkPage = () => document.documentElement.classList.contains("dark");

export function mountPlace(host: HTMLElement, initial: PlaceInput, options: PlaceOptions): Place {
  const canvas = makeCanvas(host, "place-canvas");
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, premultipliedAlpha: true });
  let renderer: Renderer | null = null;
  if (gl) {
    try {
      renderer = new Renderer(gl);
    } catch (error) {
      console.warn(error);
    }
  }
  if (!gl || !renderer) {
    // A plain ground.
    canvas.remove();
    options.onLive?.(false);
    return INERT;
  }

  const bloom = makeCanvas(host, "place-glow");
  bloom.style.mixBlendMode = "screen";
  const bloomContext = bloom.getContext("2d");

  const { still } = options;
  const simulation = new Simulation(still);
  let input = initial;
  let paper = !darkPage();
  let width = 0;
  let height = 0;
  let ratio = 1;
  let request = 0;
  let last = 0;
  let read = -Infinity;
  let settle = 0;
  let onScreen = true;
  let lost = false;
  let disposed = false;
  let looked = { x: 0, y: 0 };
  let known = "";

  const seen = () => !disposed && !lost && onScreen && document.visibilityState !== "hidden";
  const covered = () =>
    host.checkVisibility?.({ opacityProperty: true, visibilityProperty: true } as CheckVisibilityOptions) === false;

  /** The host's box and the scale it is shown at. */
  const frameOf = () => {
    const box = host.getBoundingClientRect();
    return { box, scale: box.width / (host.clientWidth || box.width || 1) || 1 };
  };

  const pageOf = (): Box => {
    const full = { left: 0, top: 0, right: width, bottom: height };
    const page = options.page?.();
    if (!page) return full;
    const { box, scale } = frameOf();
    const rect = page.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return full;
    return {
      left: (rect.left - box.left) / scale,
      top: (rect.top - box.top) / scale,
      right: (rect.right - box.left) / scale,
      bottom: (rect.bottom - box.top) / scale,
    };
  };

  /** At rest the place shows in its pane; diving, it takes the whole window. */
  let clipped = "";
  const clip = (page: Box) => {
    if (!options.page) return;
    const open = simulation.open;
    const element = options.page();
    const radius = element ? parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0 : 0;
    const shut = (value: number) => `${Math.max(0, value * (1 - open)).toFixed(1)}px`;
    const next = `inset(${shut(page.top)} ${shut(width - page.right)} ${shut(height - page.bottom)} ${shut(page.left)} round ${shut(radius)})`;
    if (next === clipped) return;
    clipped = next;
    host.style.clipPath = next;
  };

  const areaOf = (page: Box): Area => {
    const room = input.home?.room;
    const left = room ? room.left : page.left;
    const right = room ? room.right : page.right;
    return { x: left, y: page.top, width: Math.max(1, right - left), height: Math.max(1, page.bottom - page.top) };
  };

  /** Reads the page again. True when what is read, or the pane, moved. */
  const measure = () => {
    read = performance.now();
    const root = options.read();
    if (!root || !width || !height) return false;
    const { box, scale } = frameOf();
    const boxes = readBoxes(root, box, options.self).map((found) => ({
      left: found.left / scale,
      top: found.top / scale,
      right: found.right / scale,
      bottom: found.bottom / scale,
    }));
    const mask = buildMask(boxes, width, height);
    renderer!.setMask(mask);
    const next = `${mask.key}|${Object.values(pageOf()).map(Math.round).join()}`;
    if (next === known) return false;
    known = next;
    return true;
  };

  const draw = () => {
    if (!width || !height) return;
    const page = pageOf();
    simulation.resize(width, height, areaOf(page));
    if (simulation.wantsLanding) {
      const spot = lastLand?.();
      if (spot) {
        const { box, scale } = frameOf();
        simulation.landing({ x: (spot.x - box.left) / scale, y: (spot.y - box.top) / scale, r: spot.r / scale });
      }
    }
    const frame = simulation.frame();
    if (simulation.body.moved) {
      renderer!.setBody(simulation.body.points);
      simulation.body.moved = false;
    }
    renderer!.draw(frame, ratio);
    if (bloomContext) drawGlow(bloomContext, canvas, frame, width, height);
    clip(page);
  };

  const tick = (time: number) => {
    request = 0;
    if (!seen()) return;
    const interval = last ? time - last : 1000 / 30;
    if (interval < (simulation.fast ? FAST_MS : CALM_MS)) return schedule();
    last = time;
    if (time - read > READ_MS && !simulation.diving) measure();
    simulation.step(interval / 1000);
    if (!covered()) draw();
    schedule();
  };
  function schedule(): void {
    if (still) return;
    if (!request && seen()) request = requestAnimationFrame(tick);
  }
  const halt = () => {
    cancelAnimationFrame(request);
    request = 0;
    last = 0;
  };

  /** Draws now: what changed must not wait, and a still picture has no loop. */
  const redraw = () => {
    if (!seen()) return;
    simulation.step(0);
    draw();
  };

  const size = () => {
    width = host.clientWidth;
    height = host.clientHeight;
    ratio = Math.min(MAX_RATIO, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  };

  let lastLand = initial.home?.land;
  const apply = (next: PlaceInput) => {
    input = next;
    if (next.home?.land) lastLand = next.home.land;
    simulation.update({ ...next, paper });
  };

  const resizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
    if (host.clientWidth === width && host.clientHeight === height) return;
    size();
    measure();
    // A resized canvas is blank: fill it before it is painted.
    redraw();
    schedule();
  });
  resizes?.observe(host);

  const sights =
    typeof IntersectionObserver === "undefined"
      ? null
      : new IntersectionObserver((entries) => {
          onScreen = entries.at(-1)?.isIntersecting ?? true;
          if (onScreen) {
            redraw();
            schedule();
          } else halt();
        });
  sights?.observe(host);

  const themes = new MutationObserver(() => {
    const next = !darkPage();
    if (next !== paper) {
      paper = next;
      simulation.update({ ...input, paper });
    }
    if (still) redraw();
    else schedule();
  });
  themes.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "data-window-ground"] });

  const onVisibility = () => {
    if (!seen()) return halt();
    redraw();
    schedule();
  };
  document.addEventListener("visibilitychange", onVisibility);

  const onPointer = (event: PointerEvent) => {
    const { box } = frameOf();
    if (!box.width || !box.height) return;
    const x = ((event.clientX - box.left) / box.width - 0.5) * 2;
    const y = ((event.clientY - box.top) / box.height - 0.5) * 2;
    if (Math.abs(x - looked.x) < 0.01 && Math.abs(y - looked.y) < 0.01) return;
    looked = { x, y };
    simulation.pointer(x, y);
  };
  // What scrolls moves what is read.
  const onScroll = () => {
    window.clearTimeout(settle);
    settle = window.setTimeout(() => {
      if (seen() && measure() && still) redraw();
    }, SETTLE_MS);
  };
  if (!still) window.addEventListener("pointermove", onPointer, { passive: true });
  document.addEventListener("scroll", onScroll, { capture: true, passive: true });

  // A still picture has no loop to notice the page changing.
  const watch = still
    ? window.setInterval(() => {
        if (seen() && measure()) redraw();
      }, READ_MS)
    : 0;

  const onLost = (event: Event) => {
    event.preventDefault();
    lost = true;
    halt();
    canvas.style.visibility = bloom.style.visibility = "hidden";
    options.onLive?.(false);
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
    simulation.body.moved = true;
    canvas.style.visibility = bloom.style.visibility = "";
    size();
    measure();
    redraw();
    schedule();
    options.onLive?.(!still);
  };
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);

  size();
  apply(initial);
  options.onLive?.(!still);
  measure();
  redraw();
  schedule();

  return {
    update(next) {
      apply(next);
      if (still) redraw();
      else {
        // The clock does not move: a new screen is placed before it is painted.
        if (seen() && !request) draw();
        schedule();
      }
    },
    beat(beat) {
      simulation.beat(beat);
    },
    dispose() {
      disposed = true;
      halt();
      window.clearInterval(watch);
      window.clearTimeout(settle);
      resizes?.disconnect();
      sights?.disconnect();
      themes.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("pointermove", onPointer);
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      renderer?.dispose();
      // Frees the context now: a browser keeps only a few of them.
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      canvas.remove();
      bloom.remove();
      host.style.clipPath = "";
      options.onLive?.(false);
    },
  };
}
