import { mix, clamp } from "./random";

export type Color = readonly [number, number, number];

export interface ScenePalette {
  /** Light theme: ink on paper, so nothing glows. */
  paper: boolean;
  ground: Color;
  low: Color;
  mid: Color;
  high: Color;
  spark: Color;
  shrine: Color;
  beam: Color;
  flash: Color;
  /** The light, from the lowest effort to the highest. */
  effort: readonly [Color, Color, Color];
}

/** The color of the light where the effort stands, 0 to 1. */
export function effortColor({ effort }: ScenePalette, at: number): Color {
  const t = clamp(at) * 2;
  const [from, to] = t < 1 ? [effort[0], effort[1]] : [effort[1], effort[2]];
  const amount = t < 1 ? t : t - 1;
  return [mix(from[0], to[0], amount), mix(from[1], to[1], amount), mix(from[2], to[2], amount)];
}

export const cssColor = ([r, g, b]: Color, alpha = 1) =>
  `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)} / ${alpha})`;

/**
 * The theme's tokens as numbers. A probe lets the browser resolve each token
 * (mixes included) and one painted pixel turns any color space into sRGB.
 */
export function readPalette(host: HTMLElement): ScenePalette {
  const probe = host.appendChild(document.createElement("span"));
  const pixel = document.createElement("canvas");
  pixel.width = pixel.height = 1;
  const paint = pixel.getContext("2d", { willReadFrequently: true });
  const read = (token: string): Color => {
    probe.style.color = `var(${token})`;
    if (!paint) return [0, 0, 0];
    paint.fillStyle = getComputedStyle(probe).color;
    paint.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0] = paint.getImageData(0, 0, 1, 1).data;
    return [r / 255, g / 255, b / 255];
  };
  const palette: ScenePalette = {
    paper: !document.documentElement.classList.contains("dark"),
    ground: read("--scene-ground"),
    low: read("--scene-dust-low"),
    mid: read("--scene-dust-mid"),
    high: read("--scene-dust-high"),
    spark: read("--scene-spark"),
    shrine: read("--scene-shrine"),
    beam: read("--scene-beam"),
    flash: read("--scene-flash"),
    effort: [read("--construct-cold"), read("--construct-warm"), read("--construct-hot")],
  };
  probe.remove();
  return palette;
}
