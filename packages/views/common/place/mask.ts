/**
 * The calm field: where text and cards stand, the points step back. The page is
 * cut in cells; each cell holds how far it is from anything read.
 */

export const CELL = 14;
/** Distance, in cells, past which the place is free. */
const REACH = 3.4;

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Mask {
  width: number;
  height: number;
  /** One byte per cell: 0 on what is read, 255 well away from it. */
  data: Uint8Array;
  /** Changes when, and only when, the boxes do. */
  key: string;
}

/** Builds the field of a surface `width` by `height` pixels from the boxes of what is read on it. */
export function buildMask(boxes: readonly Box[], width: number, height: number): Mask {
  const w = Math.max(2, Math.ceil(width / CELL));
  const h = Math.max(2, Math.ceil(height / CELL));
  const far = new Float32Array(w * h).fill(99);
  let key = "";
  for (const box of boxes) {
    if (box.right - box.left < 2 || box.bottom - box.top < 2) continue;
    const x0 = Math.max(0, Math.floor(box.left / CELL));
    const x1 = Math.min(w, Math.ceil(box.right / CELL));
    const y0 = Math.max(0, Math.floor(box.top / CELL));
    const y1 = Math.min(h, Math.ceil(box.bottom / CELL));
    if (x1 <= x0 || y1 <= y0) continue;
    key += `${x0},${y0},${x1},${y1};`;
    for (let y = y0; y < y1; y++) far.fill(0, y * w + x0, y * w + x1);
  }
  key += `${w}x${h}`;

  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 99 : far[y * w + x]!);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      far[y * w + x] = Math.min(at(x, y), at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + 1.4, at(x + 1, y - 1) + 1.4);
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      far[y * w + x] = Math.min(at(x, y), at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + 1.4, at(x - 1, y + 1) + 1.4);
    }
  }
  const data = new Uint8Array(w * h);
  for (let i = 0; i < data.length; i++) data[i] = Math.min(255, (far[i]! / REACH) * 255);
  return { width: w, height: h, data, key };
}

/** A surface this large is a ground, not a card. */
const GROUND_SHARE = 0.45;
/** Never walk more of a page than this: enough for any screen of rows. */
const MOST_NODES = 6000;

const alphaOf = (color: string): number => {
  if (color === "transparent") return 0;
  const found = /[,/]\s*([\d.]+%?)\s*\)$/.exec(color);
  if (!found || color.startsWith("rgb(")) return 1;
  return found[1]!.endsWith("%") ? parseFloat(found[1]!) / 100 : parseFloat(found[1]!);
};

/**
 * The boxes of the text, pictures and cards shown under `root`, relative to
 * `origin`. What is out of sight, inert, or marked `data-through` is skipped
 * with all it holds.
 */
export function readBoxes(root: Element, origin: Box, skip?: Element | null): Box[] {
  const boxes: Box[] = [];
  const area = (origin.right - origin.left) * (origin.bottom - origin.top);
  const seen = (rect: DOMRect | Box) =>
    rect.right > origin.left && rect.left < origin.right && rect.bottom > origin.top && rect.top < origin.bottom;
  const add = (rect: DOMRect) => {
    if (rect.width < 2 || rect.height < 2 || !seen(rect)) return;
    boxes.push({
      left: rect.left - origin.left,
      top: rect.top - origin.top,
      right: rect.right - origin.left,
      bottom: rect.bottom - origin.top,
    });
  };
  const range = document.createRange();
  let visited = 0;
  const walk = (element: Element) => {
    for (let node = element.firstChild; node && visited < MOST_NODES; node = node.nextSibling) {
      visited++;
      if (node.nodeType === Node.TEXT_NODE) {
        if (!(node as Text).data.trim()) continue;
        range.selectNodeContents(node);
        for (const rect of range.getClientRects?.() ?? []) add(rect);
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      const child = node as Element;
      if (child === skip || /^(SCRIPT|STYLE|TEMPLATE)$/.test(child.tagName)) continue;
      if (child.hasAttribute("inert") || child.hasAttribute("data-through")) continue;
      if (child.getAttribute("aria-hidden") === "true" && child.getAttribute("data-slot") === "first-scene") continue;
      const rect = child.getBoundingClientRect();
      // Nothing of a box that is out of sight shows, unless it lets it overflow.
      const none = rect.width === 0 && rect.height === 0;
      if (!none && !seen(rect)) continue;
      if (/^(CANVAS|IMG|VIDEO|svg|IFRAME|WEBVIEW)$/.test(child.tagName)) {
        if (rect.width * rect.height <= area * GROUND_SHARE) add(rect);
        continue;
      }
      if (!none && rect.width * rect.height <= area * GROUND_SHARE) {
        const style = getComputedStyle(child);
        if (style.visibility === "hidden" || style.opacity === "0") continue;
        if (alphaOf(style.backgroundColor) > 0.1) {
          add(rect);
          // The words inside are already covered.
          continue;
        }
      }
      walk(child);
    }
  };
  walk(root);
  return boxes;
}
