// The numbers of the mode switch: one unified count for Inbox (which merges
// decisions, PR reviews, failed runs and questions), so no badge ever double-counts.

import { useEffect, useMemo } from "react";
import { useCurrentWorkspace } from "@multica/core/paths";
import { useWindowStore, type WindowMode } from "@multica/core/window";
import { useDecisionCount } from "@multica/views/projects/plan";

export function useModeCounts(): Partial<Record<WindowMode, number>> {
  const wsId = useCurrentWorkspace()?.id ?? "";
  const pilot = useDecisionCount(wsId, wsId !== "");
  const kept = useWindowStore((s) => s.counted[wsId]);
  const keep = useWindowStore((s) => s.keepCount);
  useEffect(() => {
    if (pilot !== undefined) keep(wsId, "pilot", pilot);
  }, [wsId, pilot, keep]);
  return useMemo(() => ({ pilot: pilot ?? kept?.pilot }), [pilot, kept]);
}
