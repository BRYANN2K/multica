"use client";

import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { workflowStep } from "@multica/core/issue-workflows";
import type { Issue, IssueStatus, UpdateIssueRequest } from "@multica/core/types";
import { useT } from "../../../i18n";
import { useStepHandlerLabel } from "../../../workflows/step-handler";
import { useStepLabel } from "../../utils/step-label";
import { StatusPicker } from "../pickers/status-picker";
import { StatusIcon } from "../status-icon";
import { LanePicker, useTaskWorkflow } from "../task-flow";

const VALUE =
  "cursor-pointer rounded-xs focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring enabled:hover:text-foreground";

/** Under the title: the step the task is in, the one that follows, and its lane. */
export function TaskStatusLine({
  issue,
  onUpdate,
}: {
  issue: Issue;
  /** Absent for who may not move it. */
  onUpdate?: (updates: Partial<UpdateIssueRequest>) => void;
}) {
  const { t } = useT("tasks");
  const wsId = useWorkspaceId();
  const workflow = useTaskWorkflow(issue);
  const labelOf = useStepLabel(wsId, workflow);
  const handlerLabel = useStepHandlerLabel(undefined);
  const { categoryOf, colorOf, iconOf } = useIssueStatuses(wsId);
  const current = workflow ? workflowStep(workflow, issue.status) : undefined;
  const next = current?.next_status_key;
  const who = next && workflow ? handlerLabel(workflowStep(workflow, next) ?? undefined) : null;
  const name = labelOf(issue.status);
  return (
    <div data-slot="task-status-line" className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label text-muted-foreground">
      <StatusIcon
        status={issue.status}
        category={categoryOf(issue.status)}
        color={colorOf(issue.status)}
        icon={iconOf(issue.status)}
        className="size-4 shrink-0"
      />
      <p className="min-w-0">
        {onUpdate ? (
          <StatusPicker
            status={issue.status}
            projectId={issue.project_id}
            issue={issue}
            onUpdate={onUpdate}
            align="start"
            triggerRender={<button type="button" className={VALUE} />}
            trigger={name}
          />
        ) : (
          <span>{name}</span>
        )}
        {next ? (
          <span>
            {who
              ? t(($) => $.task.then_with, { step: labelOf(next as IssueStatus), who })
              : t(($) => $.task.then, { step: labelOf(next as IssueStatus) })}
          </span>
        ) : null}
      </p>
      <LanePicker issue={issue} className="border-l pl-2 enabled:hover:text-foreground" />
    </div>
  );
}
