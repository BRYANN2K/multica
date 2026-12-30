import { UI_EASE_OUT_CSS } from "@multica/ui/lib/motion";

/** Marks what is laid over the stage rather than stacked in it. */
export const OVERLAY = "data-first-overlay";
/** The words around the box: they follow their column sideways, and no other way. */
const WORDS = ["hero", "below"];

/** The boxes laid out in the stage, through the wrappers that have none of their own. */
function* stageParts(parent: Element): Generator<{ element: HTMLElement; words: boolean }> {
  for (const child of parent.children) {
    const overlay = child.getAttribute(OVERLAY);
    if (overlay !== null) {
      if (WORDS.includes(overlay)) yield { element: child as HTMLElement, words: true };
    } else if (getComputedStyle(child).display === "contents") yield* stageParts(child);
    else yield { element: child as HTMLElement, words: false };
  }
}

/** Every element a glide may move, for who watches them. */
export function glidingElements(stage: HTMLElement): HTMLElement[] {
  return [...stageParts(stage)].map((part) => part.element);
}

function translationOf(element: Element): { x: number; y: number } {
  const { transform } = getComputedStyle(element);
  if (!transform || transform === "none") return { x: 0, y: 0 };
  const matrix = new DOMMatrixReadOnly(transform);
  return { x: matrix.m41, y: matrix.m42 };
}

/** How far the message box still has to glide down or up, in pixels. */
export function glideLeft(stage: HTMLElement, box: Element): number {
  for (const { element } of stageParts(stage)) if (element.contains(box)) return translationOf(element).y;
  return 0;
}

export interface GlideMove {
  duration: number;
  /** The edge that travels: a box that grows upwards keeps its foot. */
  anchor: "top" | "bottom";
}

interface Laid {
  x: number;
  top: number;
  bottom: number;
}

/**
 * Keeps where each box of the stage is laid out, and glides a moved one from
 * where it showed: transforms alone, its width changes at once. Without a move
 * it only takes note.
 */
export function createGlide() {
  const laid = new WeakMap<Element, Laid>();
  const running = new WeakMap<Element, Animation>();
  return (stage: HTMLElement, move: GlideMove | null) => {
    for (const { element, words } of stageParts(stage)) {
      const rect = element.getBoundingClientRect();
      if (rect.height <= 0) continue;
      const shift = translationOf(element);
      const now = { x: rect.left + rect.width / 2 - shift.x, top: rect.top - shift.y, bottom: rect.bottom - shift.y };
      const was = laid.get(element);
      laid.set(element, now);
      if (!move || !was) continue;
      const x = was.x - now.x;
      const y = words ? 0 : was[move.anchor] - now[move.anchor];
      if (Math.abs(x) < 1 && Math.abs(y) < 1) continue;
      running.get(element)?.cancel();
      const animation = element.animate?.(
        [{ transform: `translate(${x + shift.x}px, ${y + shift.y}px)` }, { transform: "none" }],
        { duration: move.duration, easing: UI_EASE_OUT_CSS },
      );
      if (animation) running.set(element, animation);
    }
  };
}
