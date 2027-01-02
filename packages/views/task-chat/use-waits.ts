"use client";

import { useAuthStore } from "@multica/core/auth";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { workflowStep } from "@multica/core/issue-workflows";
import type { Issue } from "@multica/core/types";
import { useTaskWorkflow } from "../issues/components/task-flow";
import { waitsFor } from "./standing";

/** Whether the step the task is on waits for the person reading. */
export function useWaitsForMe(issue: Issue): boolean {
  const userId = useAuthStore((s) => s.user?.id) ?? null;
  const { categoryOf } = useIssueStatuses(useWorkspaceId());
  const workflow = useTaskWorkflow(issue);
  const idle = issue.status === "backlog" || ["done", "closed"].includes(categoryOf(issue.status));
  return !idle && waitsFor(issue, workflowStep(workflow, issue.status) ?? null, userId);
}
