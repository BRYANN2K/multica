/**
 * The one door to the engine that moves work between studios: passing a task
 * on, making tasks of findings, and the links they leave. Screens call this
 * file only.
 */

import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useWorkspaceId } from "../hooks";
import { issueKeys } from "../issues/queries";
import { factoryKeys, retryServerErrors } from "../factory/queries";
import type { FindingInput, PassIssueInput } from "../types";

/** The most findings one call takes. */
export const FINDINGS_PER_CALL = 50;

/** Where a task came from and what came out of it. `supported` is false on a server without the engine. */
export function issueHandoffsOptions(wsId: string, issueId: string) {
  return queryOptions({
    queryKey: factoryKeys.handoffs(wsId, issueId),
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
    mutationFn: (findings: FindingInput[]) => api.createIssueFindings(issueId, { findings }),
    onSettled: useSettle(),
  });
}
