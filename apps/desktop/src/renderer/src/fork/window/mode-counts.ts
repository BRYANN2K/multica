// The numbers of the mode switch: what waits for the person, and what waits for
// their review. The server counts them when it can, else the plan does.

import { useMemo } from "react";
import { useWindowCounts } from "@multica/core/factory";
import { useCurrentWorkspace } from "@multica/core/paths";
import type { WindowMode } from "@multica/core/window";
import { usePlan } from "@multica/views/projects/plan";

export function useModeCounts(): Partial<Record<WindowMode, number>> {
  const wsId = useCurrentWorkspace()?.id ?? "";
  const server = useWindowCounts(wsId).data;
  const { cards } = usePlan(wsId);
  return useMemo(
    () => ({
      pilot: server ? server.waiting : cards.filter((card) => card.group === "you").length,
      review: server ? server.to_review : cards.filter((card) => card.ask === "review").length,
    }),
    [server, cards],
  );
}
