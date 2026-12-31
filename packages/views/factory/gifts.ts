/** What can be dropped on a step, or applied to it from the palette. */

import { setStepZone, stepOf, toggleStepLane, patchStep, type Draft } from "./draft";

export type Gift =
  | { kind: "agent" | "squad" | "member"; id: string }
  | { kind: "nobody" }
  | { kind: "lane" | "zone"; id: string };

export const encodeGift = (gift: Gift) => JSON.stringify(gift);

export function decodeGift(payload: string): Gift | null {
  try {
    const value = JSON.parse(payload) as Gift;
    return value && typeof value.kind === "string" ? value : null;
  } catch {
    return null;
  }
}

/**
 * The draft after a gift lands on a step. The same draft when the step cannot
 * take it: a finished step is handled by nobody.
 */
export function applyGift(draft: Draft, stepKey: string, gift: Gift, takesHandoff: boolean): Draft {
  const step = stepOf(draft, stepKey);
  if (!step) return draft;
  if (gift.kind === "lane") return toggleStepLane(draft, stepKey, gift.id);
  if (gift.kind === "zone") return setStepZone(draft, stepKey, step.zone_key === gift.id ? null : gift.id);
  if (!takesHandoff) return draft;
  if (gift.kind === "nobody") return patchStep(draft, stepKey, { handler: { type: "none" } });
  const runs = (type: string) => type === "agent" || type === "squad";
  return patchStep(draft, stepKey, {
    handler: { type: gift.kind, id: gift.id },
    // A step newly handed to an agent routes by its instructions.
    ...(runs(gift.kind) && !runs(step.handler.type) ? { route_by_instructions: true } : {}),
  });
}
