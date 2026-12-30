import { loadPlace } from "./load-place";
import { readPalette } from "./palette";
import { createGovernor, QUALITY_LEVELS } from "./quality";
import { clamp } from "./random";
import { SceneRenderer } from "./renderer";
import { Simulation, type SceneInput } from "./simulation";
import { drawStill } from "./still";

/** Where the light was last drawn: on the scene's element, in CSS pixels. */
export interface SceneLight {
  scene: HTMLElement;
  x: number;
  y: number;
}

export type StageInput = SceneInput & {
  /** Filled after each frame, for what flies from the light. */
  light?: { current: SceneLight | null };
};

export interface Stage {
  update(input: StageInput): void;
  /** Whether a departure would be seen moving. */
  animates(): boolean;
  dispose(): void;
}

/** What this device could afford last time, so that a new chat starts there. */
let sessionLevel = 0;

function makeCanvas(host: HTMLElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.className = "block size-full";
  host.append(canvas);
  return canvas;
}

export interface Surface {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext | null;
  close(): void;
}

/** The canvas and its GPU context: apart, because a cold GPU makes them slow to come. */
export function openSurface(host: HTMLElement): Surface {
  const canvas = makeCanvas(host);
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: false });
  return {
    canvas,
    gl,
    close() {
      // Frees the context now: a browser keeps only a few of them.
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
      canvas.remove();
    },
  };
}

/**
 * Puts the scene on a surface of `host` and keeps it drawn. It draws only while
 * it can be seen, and, still, only when something changes.
 */
export function mountStage(host: HTMLElement, surface: Surface, input: StageInput, reduceMotion: boolean): Stage {
  const { gl } = surface;
  let { canvas } = surface;
  let renderer: SceneRenderer | null = null;
  let flat: CanvasRenderingContext2D | null = null;
  if (gl) {
    try {
      renderer = new SceneRenderer(gl);
    } catch (error) {
      console.warn(error);
      // This one is spoken for: a flat drawing needs another.
      surface.close();
      canvas = makeCanvas(host);
    }
  }
  if (!renderer) flat = canvas.getContext("2d");

  const still = reduceMotion || !renderer;
  const simulation = new Simulation(input, still);
  const governor = createGovernor(sessionLevel);
  let palette = readPalette(host);
  let staleColors = false;
  let points: Float32Array | null = null;
  let ratio = 1;
  let width = 0;
  let height = 0;
  let box = host.getBoundingClientRect();
  let request = 0;
  let last = 0;
  let onScreen = true;
  let lost = false;
  let disposed = false;

  const seen = () => onScreen && !lost && document.visibilityState !== "hidden";

  const draw = (): number | null => {
    const frame = simulation.frame();
    if (frame.width === 0 || frame.height === 0) return null;
    // Read once per frame at most, however often the theme's attributes move.
    if (staleColors) palette = readPalette(host);
    staleColors = false;
    if (input.light) input.light.current = { scene: host, x: frame.core.x, y: frame.core.y };
    if (renderer) {
      if (simulation.soulMoved) renderer.setSoul(simulation.soul);
      simulation.soulMoved = false;
      return renderer.draw(frame, palette, ratio, QUALITY_LEVELS[governor.level]!.stride);
    }
    if (flat) {
      flat.setTransform(ratio, 0, 0, ratio, 0, 0);
      drawStill(flat, frame, palette, simulation.soul);
    }
    return null;
  };

  const tick = (time: number) => {
    request = 0;
    const interval = last ? time - last : 1000 / 60;
    last = time;
    const start = performance.now();
    simulation.step(Math.min(0.05, interval / 1000), points !== null);
    // Faded out or made invisible above us: nothing to show, but stay ready.
    const covered = host.checkVisibility?.({ opacityProperty: true, visibilityProperty: true } as CheckVisibilityOptions) === false;
    if (!covered) {
      const gpu = draw();
      if (!still && points && governor.sample({ interval, cpu: performance.now() - start, gpu })) {
        sessionLevel = governor.level;
        size();
        draw();
      }
    }
    if (!still && !simulation.done) schedule();
    else last = 0;
  };
  function schedule(): void {
    if (!request && !disposed && seen()) request = requestAnimationFrame(tick);
  }
  const halt = () => {
    cancelAnimationFrame(request);
    request = 0;
    last = 0;
  };

  function size(): void {
    box = host.getBoundingClientRect();
    width = host.clientWidth;
    height = host.clientHeight;
    // Finer than a plain screen asks: the strokes are thin. Never past two.
    ratio = Math.min(QUALITY_LEVELS[governor.level]!.ratio, clamp(window.devicePixelRatio || 1, 1.5, 2));
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    simulation.resize(width, height);
    if (width && height) renderer?.resize(canvas.width, canvas.height);
  }

  const feed = () => {
    if (!renderer) return;
    loadPlace().then(
      (made) => {
        if (disposed || lost) return;
        points = made;
        renderer?.setPlace(made);
        schedule();
      },
      // The ground and the light still show.
      (error: unknown) => console.warn(error),
    );
  };

  const resizes = new ResizeObserver(() => {
    if (host.clientWidth === width && host.clientHeight === height) return;
    size();
    // A resized canvas is blank: fill it before it is painted.
    if (seen()) {
      simulation.step(0, points !== null);
      draw();
    }
    schedule();
  });
  resizes.observe(host);

  const sights =
    typeof IntersectionObserver === "undefined"
      ? null
      : new IntersectionObserver((entries) => {
          onScreen = entries.at(-1)?.isIntersecting ?? true;
          if (onScreen) schedule();
          else halt();
        });
  sights?.observe(host);

  const themes = new MutationObserver(() => {
    staleColors = true;
    schedule();
  });
  themes.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style", "data-theme", "data-backdrop", "data-window-ground"],
  });

  const onVisibility = () => (seen() ? schedule() : halt());
  document.addEventListener("visibilitychange", onVisibility);

  const onPointer = (event: PointerEvent) => {
    const x = ((event.clientX - box.left) / box.width) * 2 - 1;
    const y = ((event.clientY - box.top) / box.height) * 2 - 1;
    const inside = Math.abs(x) <= 1 && Math.abs(y) <= 1;
    simulation.pointer(inside ? x : 0, inside ? y : 0);
  };
  const onLeave = () => simulation.pointer(0, 0);
  if (!still) {
    window.addEventListener("pointermove", onPointer, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
  }

  const onLost = (event: Event) => {
    event.preventDefault();
    lost = true;
    halt();
    canvas.style.visibility = "hidden";
  };
  const onRestored = () => {
    lost = false;
    // Everything on the GPU went with the context.
    renderer = new SceneRenderer(gl!);
    simulation.soulMoved = true;
    points = null;
    size();
    canvas.style.visibility = "";
    feed();
    schedule();
  };
  if (renderer) {
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", onRestored);
  }

  size();
  feed();
  schedule();

  return {
    update(next) {
      if (simulation.update(next)) schedule();
    },
    animates: () => !still && seen(),
    dispose() {
      disposed = true;
      halt();
      resizes.disconnect();
      sights?.disconnect();
      themes.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pointermove", onPointer);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      renderer?.dispose();
      if (renderer || !gl) surface.close();
      canvas.remove();
    },
  };
}
