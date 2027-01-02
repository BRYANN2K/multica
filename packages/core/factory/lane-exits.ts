/** Where a task goes next in its own lane, from the workflow alone. */

import { stepExits } from "../projects/plan";
import type { Issue, IssueWorkflow } from "../types";
import type { FactoryWorkflow } from "../types/factory";
import { laneOf, takes } from "./task-steps";

/**
 * The step that follows the task's in its lane, or null when the workflow
 * offers none. A step the lane does not take is passed through, along its own
 * next step.
 */
export function laneNext(
  workflow: IssueWorkflow | null,
  issue: Pick<Issue, "status" | "lane_key">,
  aside?: (status: string) => boolean,
): string | null {
  const { lanes = [], default_lane_key: defaultLaneKey, steps = [] } = (workflow ?? {}) as Partial<FactoryWorkflow>;
  const lane = laneOf({ lanes, defaultLaneKey, laneKey: issue.lane_key });
  const seen = new Set([issue.status]);
  let next = stepExits(workflow, issue.status, aside).next;
  while (next && !seen.has(next)) {
    const step = steps.find((s) => s.status_key === next);
    if (!step) return null;
    if (takes(step, lane, lanes)) return next;
    seen.add(next);
    next = stepExits(workflow, next, aside).next;
  }
  return null;
}
