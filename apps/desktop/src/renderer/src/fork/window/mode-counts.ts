// The numbers of the mode switch: the same lists the two pages show, so a badge
// never says another number than its page.

import { useMemo } from "react";
import { useCurrentWorkspace } from "@multica/core/paths";
import type { WindowMode } from "@multica/core/window";
import { useDecisionCount } from "@multica/views/projects/plan";
import { useReviewCount } from "@multica/views/review-queue";

export function useModeCounts(): Partial<Record<WindowMode, number>> {
  const wsId = useCurrentWorkspace()?.id ?? "";
  const pilot = useDecisionCount(wsId, wsId !== "");
  const review = useReviewCount(wsId, wsId !== "");
  return useMemo(() => ({ pilot, review }), [pilot, review]);
}
