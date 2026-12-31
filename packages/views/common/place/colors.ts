export type Rgb = [number, number, number];

const gamma = (value: number) => {
  const clamped = Math.max(0, Math.min(1, value));
  return clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055;
};

/** An oklch color as sRGB, 0 to 1, cut to the gamut. */
export function oklchRgb(lightness: number, chroma: number, hue: number): Rgb {
  const radians = (hue * Math.PI) / 180;
  const a = chroma * Math.cos(radians);
  const b = chroma * Math.sin(radians);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/** The color a light of this hue takes, on a dark page or as ink on paper. */
export const lightRgb = (hue: number, paper: boolean): Rgb => (paper ? oklchRgb(0.74, 0.21, hue) : oklchRgb(0.77, 0.185, hue));

/** A hue made from a name: the same name always the same color. */
export function hueOfName(name: string): number {
  let hash = 2166136261;
  for (const char of name.normalize("NFKD").toLowerCase()) {
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619) >>> 0;
  }
  return hash % 360;
}
