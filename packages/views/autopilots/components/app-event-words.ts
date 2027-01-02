"use client";

import { useQuery } from "@tanstack/react-query";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows";
import type { AutomationAppEvent } from "@multica/core/types";
import { stepName } from "@multica/core/factory/step-name";
import { useStatusLabel } from "../../issues/utils/status-label";
import { useT } from "../../i18n";

/** What an app event waits for, in the workspace's own words for its steps. */
export function useAppEventWords(): (event: AutomationAppEvent | undefined) => string {
  const { t } = useT("automations");
  const wsId = useWorkspaceId();
  const labelOf = useStatusLabel(wsId);
  const workflows = useQuery(issueWorkflowListOptions(wsId)).data;
  return (event) => {
    if (event?.type === "release_merged") return t(($) => $.event.release_merged);
    if (event?.type !== "step_reached" || !event.status_key) return t(($) => $.event.other);
    const followed = event.workflow_id ? workflows?.find((w) => w.id === event.workflow_id) : undefined;
    const step = stepName(followed, event.status_key, labelOf(event.status_key));
    const workflow = followed?.name;
    return workflow
      ? t(($) => $.event.step_reached_in, { step, workflow })
      : t(($) => $.event.step_reached, { step });
  };
}
