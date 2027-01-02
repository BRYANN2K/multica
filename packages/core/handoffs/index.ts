/**
 * The one door to the engine that moves work between studios: passing a task
 * on, making tasks of findings, and the links they leave. Screens call this
 * file only.
 */

import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { retryServerErrors } from "../factory/queries";
import { useWorkspaceId } from "../hooks";
import { issueKeys } from "../issues/queries";
import { factoryKeys } from "../factory/queries";
import type { PassIssueInput, FindingTaskInput } from "./schema";

export * from "./schema";

export const handoffKeys = {
  all: (wsId: string) => ["handoffs", wsId] as const,
  issue: (wsId: string, issueId: string) => [...handoffKeys.all(wsId), issueId] as const,
};

/** Where a task came from and what came out of it. `supported` is false on a server without the engine. */
export function issueHandoffsOptions(wsId: string, issueId: string) {
  return queryOptions({
    queryKey: handoffKeys.issue(wsId, issueId),
    queryFn: ({ signal }) => api.getIssueHandoffs(wsId, issueId, signal),
    enabled: !!issueId,
    staleTime: 30_000,
    retry: retryServerErrors,
  });
}

function useSettle() {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  return () => {
    void qc.invalidateQueries({ queryKey: handoffKeys.all(wsId) });
    void qc.invalidateQueries({ queryKey: issueKeys.all(wsId) });
    void qc.invalidateQueries({ queryKey: factoryKeys.all(wsId) });
  };
}

/** Makes the linked task in another studio. Passing twice to one studio gives the same task. */
export function usePassIssue(issueId: string) {
  return useMutation({ mutationFn: (data: PassIssueInput) => api.passIssue(issueId, data), onSettled: useSettle() });
}

/** Linked tasks for findings, all of them or none; a finding already made into one gives that one. */
export function useCreateFindingTasks(issueId: string) {
  return useMutation({
    mutationFn: (findings: FindingTaskInput[]) => api.createFindingTasks(issueId, findings),
    onSettled: useSettle(),
  });
}
