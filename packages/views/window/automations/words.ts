"use client";

import { toast } from "sonner";
import { clientErrorMessage, errorCode } from "@multica/core/api";
import { FINDING_SEVERITIES, type AutomationOutcome } from "@multica/core/autopilots/watch";
import type { FindingSeverity } from "@multica/core/types";
import { useT } from "../../i18n";

const PROBLEMS = ["project_gone", "project_archived", "studio_gone", "lane_gone", "no_person"] as const;
type Problem = (typeof PROBLEMS)[number];

/** Why a task cannot take a road; a problem this app does not know gets a general sentence. */
export function useProblemWords(): (problem: string) => string {
  const { t } = useT("automations");
  return (problem) =>
    PROBLEMS.includes(problem as Problem)
      ? t(($) => $.problem[problem as Problem])
      : t(($) => $.problem.other);
}

/** Says why something was not saved: the road that was refused, or the server's own words. */
export function useSaveFailed(): (error: unknown) => void {
  const { t } = useT("automations");
  const words = useProblemWords();
  return (error) => {
    const code = errorCode(error);
    const problem = code?.startsWith("automation_") ? code.slice("automation_".length) : null;
    toast.error(problem ? words(problem) : clientErrorMessage(error) || t(($) => $.save_failed));
  };
}

/** A severity in words; one of a newer server keeps its own. */
export function useSeverityWords(): (severity: string) => string {
  const { t } = useT("automations");
  return (severity) =>
    FINDING_SEVERITIES.includes(severity as FindingSeverity)
      ? t(($) => $.severity[severity as FindingSeverity])
      : severity;
}

export const OUTCOME_TONE: Record<AutomationOutcome["kind"], string> = {
  tasks: "text-success",
  updated: "text-success",
  over: "text-warning",
  nothing: "text-muted-foreground",
  done: "text-muted-foreground",
  prepared: "text-muted-foreground",
  never: "text-muted-foreground",
  unknown: "text-muted-foreground",
  running: "text-info",
  skipped: "text-warning",
  failed: "text-destructive",
};

export function useOutcomeWords(): (outcome: AutomationOutcome) => string {
  const { t } = useT("automations");
  return (outcome) =>
    outcome.kind === "tasks"
      ? t(($) => $.outcome.tasks, { count: outcome.count })
      : outcome.kind === "updated"
        ? t(($) => $.outcome.updated, { count: outcome.count })
        : t(($) => $.outcome[outcome.kind]);
}
