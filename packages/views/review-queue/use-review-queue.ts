"use client";

import { useMemo } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuthStore } from "@multica/core/auth";
import { githubKeys, issuePullRequestSummariesOptions, issuePullRequestsOptions } from "@multica/core/github/queries";
import type { GitHubPullRequest } from "@multica/core/types";
import { usePlan, type Plan } from "../projects/components/plan/use-plan";
import { buildQueue, queuedCards, type Queue } from "./queue-model";

/**
 * Pull requests read ahead, so that their checks, conflicts and size show in the
 * list and decide its order. Past this the list keeps what the workspace-wide
 * summary says until the task is opened.
 */
export const READ_AHEAD = 60;

export interface ReviewQueue extends Queue {
  plan: Plan;
  loading: boolean;
  /** Nothing could be read: there is no queue to show. */
  failed: boolean;
  retry: () => void;
}

export function useReviewQueue(wsId: string, enabled = true): ReviewQueue {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const plan = usePlan(wsId, enabled);
  const summaries = useQuery({ ...issuePullRequestSummariesOptions(wsId), enabled: enabled && !!wsId });
  const client = useQueryClient();
  const byIssue = summaries.data;

  const ids = useMemo(
    () =>
      queuedCards(plan.cards, byIssue ?? {}, userId)
        .toSorted((a, b) => (a.issue.last_activity_at ?? a.issue.updated_at).localeCompare(b.issue.last_activity_at ?? b.issue.updated_at))
        .slice(0, READ_AHEAD)
        .map((card) => card.issue.id),
    [plan.cards, byIssue, userId],
  );
  const reads = useQueries({ queries: ids.map((id) => issuePullRequestsOptions(id)) });
  const readAt = reads.map((read) => read.dataUpdatedAt).join();
  const pulls = useMemo(
    () => {
      const map = new Map<string, readonly GitHubPullRequest[]>();
      for (const id of ids) {
        const data = client.getQueryData<{ pull_requests: GitHubPullRequest[] }>(githubKeys.pullRequests(id));
        if (data) map.set(id, data.pull_requests);
      }
      return map;
    },
    // `readAt` changes when one of the lists was read again.
    [ids, readAt, client],
  );

  const queue = useMemo(
    () => buildQueue({ cards: plan.cards, summaries: byIssue ?? {}, pulls, tasksByIssue: plan.tasksByIssue, userId }),
    [plan.cards, byIssue, pulls, plan.tasksByIssue, userId],
  );

  const down = summaries.isError && byIssue === undefined;
  return {
    ...queue,
    plan,
    // The order would jump as each list arrives: wait for the first of them.
    loading: enabled && (plan.loading || (summaries.isPending && !summaries.isError) || reads.some((read) => read.isPending && !read.isError)),
    failed: plan.failed || down,
    retry: () => {
      plan.retry();
      if (summaries.isError) void summaries.refetch();
      for (const read of reads) if (read.isError) void read.refetch();
    },
  };
}

/** The number beside the Review mode: what waits for a verdict. */
export function useReviewCount(wsId: string, enabled = true): number {
  const queue = useReviewQueue(wsId, enabled);
  return queue.loading ? 0 : queue.waiting.length;
}
