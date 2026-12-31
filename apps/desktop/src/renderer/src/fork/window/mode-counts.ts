// The numbers of the mode switch: the same lists the two pages show, so a badge
// never says another number than its page. They are counted when the window is
// quiet; until then the last known number shows, and none before the first one.

import { useEffect, useMemo } from "react";
import { useCurrentWorkspace } from "@multica/core/paths";
import { useWindowStore, type WindowMode } from "@multica/core/window";
import { useDecisionCount } from "@multica/views/projects/plan";
import { useReviewCount } from "@multica/views/review-queue";

export function useModeCounts(): Partial<Record<WindowMode, number>> {
  const wsId = useCurrentWorkspace()?.id ?? "";
  const pilot = useDecisionCount(wsId, wsId !== "");
  const review = useReviewCount(wsId, wsId !== "");
  const kept = useWindowStore((s) => s.counted[wsId]);
  const keep = useWindowStore((s) => s.keepCount);
  useEffect(() => {
    if (pilot !== undefined) keep(wsId, "pilot", pilot);
    if (review !== undefined) keep(wsId, "review", review);
  }, [wsId, pilot, review, keep]);
  return useMemo(
    () => ({ pilot: pilot ?? kept?.pilot, review: review ?? kept?.review }),
    [pilot, review, kept],
  );
}
