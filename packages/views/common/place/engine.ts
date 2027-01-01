/**
 * The place on a screen: the canvases, and everything the painter has to be
 * told about the page: its size, the pane, what is read over it, whether it is
 * seen. The drawing itself is `painter.ts`, in a worker when the browser can,
 * so that a busy page does not stop it. Without WebGL2, or while the context is
 * lost, the ground under it shows alone.
 */

import type { PlaceBeat, PlaceSpot } from "@multica/core/window";
import { buildMask, readBoxes, type Box } from "./mask";
import { createPainter, type Canvases, type FromPainter, type Painter, type ToPainter } from "./painter";
import { OPEN_MS, type SimInput } from "./simulation";

/** How often what is read is measured again when idle. */
const READ_MS = 800;
/** After a scroll, the page is read once it rests. */
const SETTLE_MS = 110;
/** While a dive runs, how often the pane is located again: the frame moves it. */
const FOLLOW_MS = 100;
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
  /** The dive under way came too slowly and was given up. */
  onSlow?: () => void;
}

export interface Place {
  update(input: PlaceInput): void;
  beat(beat: PlaceBeat): void;
  /** `go`: the message is leaving, move now. Else give up a dive under way. */
  dive(go: boolean): void;
  dispose(): void;
}

const INERT: Place = { update: () => {}, beat: () => {}, dive: () => {}, dispose: () => {} };

function makeCanvas(host: HTMLElement, slot: string): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.dataset.slot = slot;
  canvas.setAttribute("aria-hidden", "true");
  canvas.className = "pointer-events-none absolute inset-0 block size-full";
  host.append(canvas);
  return canvas;
}

/** The painter in a worker when the canvases can be handed to one, else here. */
function openPainter(
  canvases: { ground: HTMLCanvasElement; points: HTMLCanvasElement; glow: HTMLCanvasElement },
  still: boolean,
  hear: (message: FromPainter) => void,
): Painter | null {
  if (typeof Worker === "undefined" || !("transferControlToOffscreen" in canvases.points)) {
    return createPainter(canvases, still, hear);
  }
  const worker = new Worker(new URL("./painter-worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (event: MessageEvent<FromPainter>) => hear(event.data);
  worker.onerror = () => hear({ type: "failed" });
  const offscreen: Canvases = {
    ground: canvases.ground.transferControlToOffscreen(),
    points: canvases.points.transferControlToOffscreen(),
    glow: canvases.glow.transferControlToOffscreen(),
  };
  worker.postMessage({ type: "open", canvases: offscreen, still }, Object.values(offscreen) as OffscreenCanvas[]);
  return {
    send: (message) => worker.postMessage(message),
    // The GPU context goes with the worker.
    dispose: () => worker.terminate(),
  };
}

const darkPage = () => document.documentElement.classList.contains("dark");

export function mountPlace(host: HTMLElement, initial: PlaceInput, options: PlaceOptions): Place {
  const canvases = {
    ground: makeCanvas(host, "place-ground-canvas"),
    points: makeCanvas(host, "place-canvas"),
    glow: makeCanvas(host, "place-glow"),
  };
  canvases.glow.style.mixBlendMode = "screen";
  const elements = Object.values(canvases);
  const removeCanvases = () => {
    for (const canvas of elements) canvas.remove();
    host.removeAttribute("data-painted");
  };

  const { still } = options;
  let input = initial;
  let paper = !darkPage();
  let width = 0;
  let height = 0;
  let settle = 0;
  let scrolling = false;
  let scrollRaf = 0;
  let scrollTarget: Element | null = null;
  let scrollOrigin = { x: 0, y: 0 };
  const measuredScroll = new WeakMap<Element, { x: number; y: number }>();
  let follow = 0;
  let followUntil = 0;
  let onScreen = true;
  let failed = false;
  let disposed = false;
  let looked = { x: 0, y: 0 };
  let known = "";
  let knownMask = "";
  let watched: Element | null = null;
  let resizes: ResizeObserver | null = null;
  let lastLand = initial.home?.land;

  const stopFollowing = () => {
    window.clearInterval(follow);
    follow = 0;
  };

  /** The host's box and the scale it is shown at. */
  const frameOf = () => {
    const box = host.getBoundingClientRect();
    return { box, scale: box.width / (host.clientWidth || box.width || 1) || 1 };
  };

  const hear = (message: FromPainter) => {
    if (disposed) return;
    switch (message.type) {
      case "shown":
        host.toggleAttribute("data-painted", message.shown);
        for (const canvas of elements) canvas.style.visibility = message.shown ? "" : "hidden";
        options.onLive?.(message.shown && !still);
        return;
      case "failed":
        failed = true;
        stopFollowing();
        removeCanvases();
        options.onLive?.(false);
        return;
      case "land": {
        const spot: PlaceSpot | null | undefined = lastLand?.();
        if (!spot) return;
        const { box, scale } = frameOf();
        send({ type: "landing", spot: { x: (spot.x - box.left) / scale, y: (spot.y - box.top) / scale, r: spot.r / scale } });
        return;
      }
      case "slow":
        options.onSlow?.();
    }
  };

  const painter = openPainter(canvases, still, hear);
  if (!painter || failed) {
    // A plain ground.
    removeCanvases();
    options.onLive?.(false);
    return INERT;
  }
  const send = (message: ToPainter) => {
    if (!disposed && !failed) painter.send(message);
  };

  const onScreenAndShown = () => onScreen && document.visibilityState !== "hidden";
  /** Tells the painter whether anyone can see it. What covers it says nothing: it is looked for. */
  const see = () => {
    const covered =
      host.checkVisibility?.({ opacityProperty: true, visibilityProperty: true } as CheckVisibilityOptions) === false;
    send({ type: "seen", seen: onScreenAndShown() && !covered });
  };

  const pageOf = (element: Element | null): Box => {
    const full = { left: 0, top: 0, right: width, bottom: height };
    if (!element) return full;
    const { box, scale } = frameOf();
    const rect = element.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return full;
    return {
      left: (rect.left - box.left) / scale,
      top: (rect.top - box.top) / scale,
      right: (rect.right - box.left) / scale,
      bottom: (rect.bottom - box.top) / scale,
    };
  };

  /**
   * Tells the painter where the pane is and, unless `quick`, what is read over
   * it. Says nothing when nothing moved.
   */
  const measure = (quick = false) => {
    if (disposed || failed || !width || !height) return;
    const element = options.page?.() ?? null;
    if (element !== watched) {
      if (watched) resizes?.unobserve(watched);
      if (element) resizes?.observe(element);
      watched = element;
    }
    const page = options.page ? pageOf(element) : null;
    const radius = element ? parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0 : 0;
    // The pane's color is what the host's `color` says it is (`place.css`).
    const ground = options.page ? getComputedStyle(host).color : "";
    let mask = null;
    const root = quick ? null : options.read();
    if (root) {
      measuredScroll.set(root, { x: root.scrollLeft, y: root.scrollTop });
      if (scrollTarget) measuredScroll.set(scrollTarget, { x: scrollTarget.scrollLeft, y: scrollTarget.scrollTop });
      const { box, scale } = frameOf();
      const boxes = readBoxes(root, box, options.self).map((found) => ({
        left: found.left / scale,
        top: found.top / scale,
        right: found.right / scale,
        bottom: found.bottom / scale,
      }));
      const built = buildMask(boxes, width, height);
      if (built.key !== knownMask) {
        knownMask = built.key;
        mask = built;
      }
    }
    const next = `${page ? Object.values(page).map(Math.round).join() : ""}|${radius}|${ground}`;
    if (next === known && !mask) return;
    known = next;
    send({ type: "layout", page, radius, ground, mask });
  };

  const tellInput = () => {
    const { home } = input;
    let told = home;
    if (home?.land) {
      lastLand = home.land;
      // What stays with the page: a function cannot be handed to a worker.
      const { land: _, ...rest } = home;
      told = rest;
    }
    send({ type: "input", input: { ...input, home: told, paper } });
  };

  const size = () => {
    width = host.clientWidth;
    height = host.clientHeight;
    known = knownMask = "";
    send({ type: "size", width, height, ratio: Math.min(MAX_RATIO, window.devicePixelRatio || 1) });
  };

  resizes =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(() => {
          if (host.clientWidth !== width || host.clientHeight !== height) {
            size();
            measure();
          } else measure(follow !== 0);
        });
  resizes?.observe(host);

  const sights =
    typeof IntersectionObserver === "undefined"
      ? null
      : new IntersectionObserver((entries) => {
          onScreen = entries.at(-1)?.isIntersecting ?? true;
          see();
        });
  sights?.observe(host);
  document.addEventListener("visibilitychange", see);

  const themes = new MutationObserver(() => {
    const next = !darkPage();
    if (next !== paper) {
      paper = next;
      tellInput();
    }
    measure(true);
  });
  themes.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style", "data-theme", "data-window-ground", "data-backdrop"],
  });

  const onPointer = (event: PointerEvent) => {
    const { box } = frameOf();
    if (!box.width || !box.height) return;
    const x = ((event.clientX - box.left) / box.width - 0.5) * 2;
    const y = ((event.clientY - box.top) / box.height - 0.5) * 2;
    if (Math.abs(x - looked.x) < 0.01 && Math.abs(y - looked.y) < 0.01) return;
    looked = { x, y };
    send({ type: "pointer", x, y });
  };
  // Track live scroll on the GPU without touching layout; re-read once it rests.
  const onScroll = (event: Event) => {
    const target = event.target instanceof Element ? event.target : null;
    const root = options.read();
    if (target && root && (target === root || root.contains(target))) {
      if (!scrolling || scrollTarget !== target) {
        scrollTarget = target;
        scrollOrigin = measuredScroll.get(target) ?? { x: 0, y: 0 };
      }
      scrolling = true;
      if (!scrollRaf) {
        scrollRaf = requestAnimationFrame(() => {
          scrollRaf = 0;
          if (disposed || !scrollTarget) return;
          const { scale } = frameOf();
          send({
            type: "scroll",
            dx: (scrollTarget.scrollLeft - scrollOrigin.x) / scale,
            dy: (scrollTarget.scrollTop - scrollOrigin.y) / scale,
            active: true,
          });
        });
      }
    }
    window.clearTimeout(settle);
    settle = window.setTimeout(() => {
      const wasScrolling = scrolling;
      scrolling = false;
      const lastTarget = scrollTarget;
      scrollTarget = null;
      if (wasScrolling && lastTarget) {
        measuredScroll.set(lastTarget, { x: lastTarget.scrollLeft, y: lastTarget.scrollTop });
        const { scale } = frameOf();
        send({
          type: "scroll",
          dx: (lastTarget.scrollLeft - scrollOrigin.x) / scale,
          dy: (lastTarget.scrollTop - scrollOrigin.y) / scale,
          active: false,
        });
      }
      if (onScreenAndShown()) measure();
    }, SETTLE_MS);
  };
  if (!still) window.addEventListener("pointermove", onPointer, { passive: true });
  document.addEventListener("scroll", onScroll, { capture: true, passive: true });

  const watch = window.setInterval(() => {
    see();
    if (onScreenAndShown() && !follow && !scrolling) measure();
  }, READ_MS);

  size();
  tellInput();
  measure();
  see();

  return {
    update(next) {
      input = next;
      tellInput();
    },
    beat(beat) {
      send({ type: "beat", beat });
    },
    dive(go) {
      if (still) return;
      send({ type: go ? "dive" : "skip" });
      stopFollowing();
      if (!go) return;
      followUntil = performance.now() + OPEN_MS;
      follow = window.setInterval(() => {
        const done = performance.now() >= followUntil;
        // The page is read again only once the crossing is over.
        if (done) stopFollowing();
        measure(!done);
      }, FOLLOW_MS);
    },
    dispose() {
      disposed = true;
      stopFollowing();
      window.clearInterval(watch);
      window.clearTimeout(settle);
      if (scrollRaf) cancelAnimationFrame(scrollRaf);
      resizes?.disconnect();
      sights?.disconnect();
      themes.disconnect();
      document.removeEventListener("visibilitychange", see);
      document.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("pointermove", onPointer);
      painter.dispose();
      removeCanvases();
      options.onLive?.(false);
    },
  };
}
