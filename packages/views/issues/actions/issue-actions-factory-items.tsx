"use client";

/**
 * What a step's sheet used to offer on a task and a task row no longer does:
 * starting its agent, and following it on the factory map.
 */

import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { agentTaskSnapshotOptions } from "@multica/core/agents";
import { api, dispatchReasonCode } from "@multica/core/api";
import { useWorkspaceId } from "@multica/core/hooks";
import { useWorkspacePaths } from "@multica/core/paths";
import type { Issue } from "@multica/core/types";
import { Milestone, Play } from "@multica/ui/icons";
import type { MenuPrimitives } from "../../common/menu-primitives";
import { useT } from "../../i18n";
import { useNavigation } from "../../navigation";
import { selectIssueTasks } from "../surface/activity";

export function IssueFactoryMenuItems({
  issue,
  workflowId,
  primitives: P,
}: {
  issue: Issue;
  workflowId: string | undefined;
  primitives: MenuPrimitives;
}) {
  const { t } = useT("issues");
  const paths = useWorkspacePaths();
  const navigation = useNavigation();
  const runs = useQuery(agentTaskSnapshotOptions(useWorkspaceId()));
  const { running, queued } = selectIssueTasks(runs.data ?? [], issue.id);
  const idle = running.length === 0 && queued.length === 0;
  const runnable = issue.assignee_type === "agent" || issue.assignee_type === "squad";

  const start = () =>
    void api.rerunIssue(issue.id).then(
      () => toast.success(t(($) => $.actions.run_started, { identifier: issue.identifier })),
      (error: unknown) =>
        toast.error(
          dispatchReasonCode(error) === "invocation_not_allowed"
            ? t(($) => $.execution_log.retry_blocked)
            : error instanceof Error
              ? error.message
              : t(($) => $.execution_log.retry_failed),
        ),
    );
  const follow = () => {
    const query = new URLSearchParams({ layout: "map", task: issue.id });
    if (workflowId) query.set("factory", workflowId);
    navigation.push(`${paths.issues()}?${query}`);
  };

  return (
    <>
      {runnable && idle && (
        <P.Item onClick={start}>
          <Play className="h-3.5 w-3.5" />
          {t(($) => $.actions.start_run)}
        </P.Item>
      )}
      <P.Item onClick={follow}>
        <Milestone className="h-3.5 w-3.5" />
        {t(($) => $.actions.show_on_map)}
      </P.Item>
    </>
  );
}
