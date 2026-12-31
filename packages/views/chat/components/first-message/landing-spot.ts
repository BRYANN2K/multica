import type { PlaceSpot } from "@multica/core/window";

/** The radius a turn's light has in the list. */
const RADIUS = 12;

const last = (root: Element, selector: string) => [...root.querySelectorAll(selector)].at(-1);

/**
 * Where the first answer appears, in viewport pixels: the light of the turn
 * when it is drawn, the head of the turn, or under what was just sent.
 */
export function landingSpot(stage: Element | null): PlaceSpot | null {
  if (!stage) return null;
  const live = last(stage, '[data-slot="soul-live"]');
  if (live) {
    const rect = live.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, r: rect.width / 2 };
  }
  const turn = last(stage, '[data-mc="chat-message"][data-role="assistant"]');
  if (turn) {
    const rect = (turn.firstElementChild ?? turn).getBoundingClientRect();
    return { x: rect.left + RADIUS, y: rect.top + RADIUS, r: RADIUS };
  }
  const sent = last(stage, '[data-mc="chat-message"][data-role="user"]');
  const column = stage.querySelector('[data-slot="chat-input-surface"]')?.getBoundingClientRect();
  if (!sent || !column) return null;
  return { x: column.left + RADIUS * 2, y: sent.getBoundingClientRect().bottom + RADIUS * 2, r: RADIUS };
}
