"use client";

import { useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@multica/core/api";
import { useWorkspaceId } from "@multica/core/hooks";
import { useUpdateIssue } from "@multica/core/issues/mutations";
import { issueDetailOptions } from "@multica/core/issues/queries";
import type { Issue, IssueStatus } from "@multica/core/types";

/** `current` is where the task stands when it did not move from the step seen. */
export type MoveResult = { moved: true } | { moved: false; current: string };

const changedSince = (error: unknown) =>
  error instanceof ApiError &&
  error.status === 409 &&
  (error.body as { code?: unknown } | undefined)?.code === "revision_conflict";

/**
 * Moves a task only from the step the person saw: somebody else, or an agent,
 * may have moved it while a dialog was open. Any other edit does not stop it.
 */
export function useGuardedMove(issue: Pick<Issue, "id">) {
  const wsId = useWorkspaceId();
  const client = useQueryClient();
  const update = useUpdateIssue();
  const read = () => client.fetchQuery({ ...issueDetailOptions(wsId, issue.id), staleTime: 0 });

  const move = async (from: string, to: string): Promise<MoveResult> => {
    for (let attempt = 0; ; attempt++) {
      const now = await read();
      // Already there: an earlier answer was lost on its way back.
      if (now.status === to) return { moved: true };
      if (now.status !== from) return { moved: false, current: now.status };
      try {
        await update.mutateAsync({ id: issue.id, status: to as IssueStatus, expected_revision: now.revision });
        return { moved: true };
      } catch (error) {
        if (attempt > 0 || !changedSince(error)) throw error;
      }
    }
  };

  return { read, move };
}
