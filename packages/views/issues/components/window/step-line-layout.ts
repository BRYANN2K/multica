/** What a step shows: an agent works there, it waits for the person, it is empty. */
export type StepTone = "agent" | "you" | "idle" | "empty";

export interface StepLineItem {
  key: string;
  label: string;
  tone: StepTone;
  folded: boolean;
  /** The step the workflow allows this one to send work back to. */
  backKey: string | null;
}

export const COLUMN_WIDTH = 280;
export const FOLDED_WIDTH = 32;
export const COLUMN_GAP = 8;
/** Where an open column's node sits, from its left edge: above the first letter. */
const NODE_INSET = 20;

export interface StepArc {
  from: string;
  to: string;
  path: string;
  head: string;
}

export const LINE_Y = 40;

export function stepLineLayout(items: readonly StepLineItem[]) {
  const x = new Map<string, number>();
  let left = 0;
  for (const item of items) {
    const width = item.folded ? FOLDED_WIDTH : COLUMN_WIDTH;
    x.set(item.key, left + (item.folded ? width / 2 : NODE_INSET));
    left += width + COLUMN_GAP;
  }
  const arcs: StepArc[] = [];
  for (const item of items) {
    const from = x.get(item.key)!;
    const to = item.backKey === null ? undefined : x.get(item.backKey);
    // A way back goes left: anything else is not one this line can draw.
    if (to === undefined || to >= from) continue;
    const span = from - to;
    const height = Math.min(26, 14 + span / 60);
    const top = LINE_Y - 8 - height;
    const r = Math.min(9, span / 2);
    arcs.push({
      from: item.key,
      to: item.backKey!,
      path: `M${from} ${LINE_Y - 9}V${top + r}Q${from} ${top} ${from - r} ${top}H${to + r}Q${to} ${top} ${to} ${top + r}V${LINE_Y - 11}`,
      head: `M${to - 3} ${LINE_Y - 14}L${to} ${LINE_Y - 10}L${to + 3} ${LINE_Y - 14}`,
    });
  }
  return { x, arcs, width: Math.max(0, left - COLUMN_GAP) };
}
