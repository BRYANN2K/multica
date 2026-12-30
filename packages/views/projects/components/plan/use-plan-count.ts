"use client";

import { usePlan } from "./use-plan";

/** Cards that wait for the viewer or for anyone: the number beside "Plan". */
export function usePlanCount(wsId: string, enabled: boolean): number {
  const { cards, loading } = usePlan(wsId, enabled);
  return loading ? 0 : cards.filter((c) => c.group === "you" || c.group === "nobody").length;
}
