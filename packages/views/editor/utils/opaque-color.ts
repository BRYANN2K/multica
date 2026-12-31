/**
 * What a stack of colors looks like once painted, as `rgb()`.
 *
 * Mermaid's color parser only reads legacy color syntax and derives other
 * colors from what it gets, so it needs a solid one. Canvas parses modern
 * values such as oklch(). A see-through token has to be painted over what
 * stands behind it: read alone, 6% of white comes back as plain white.
 *
 * `layers` go from the back to the front; the first one should be opaque.
 */
export function opaqueColor(
  layers: readonly string[],
  fallback: string,
  ownerDocument: Document,
): string {
  const canvas = ownerDocument.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return fallback;

  for (const layer of layers) {
    // An unreadable value leaves fillStyle as it was: reset it to nothing.
    context.fillStyle = "transparent";
    context.fillStyle = layer;
    context.fillRect(0, 0, 1, 1);
  }
  const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;

  return `rgb(${red}, ${green}, ${blue})`;
}
