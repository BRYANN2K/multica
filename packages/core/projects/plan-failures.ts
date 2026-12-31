import { queryOptions } from "@tanstack/react-query";
import { agentTaskSnapshotKeys } from "../agents/queries";
import { api } from "../api";

/**
 * The open tasks whose latest run failed and that nothing works on. A server
 * that cannot say answers `supported: false`: the task snapshot is then all
 * there is.
 */
export function issueRunFailuresOptions(wsId: string) {
  // Under the snapshot's key: every change of a run reads both again.
  const queryKey = [...agentTaskSnapshotKeys.all(wsId), "failures"] as const;
  return queryOptions({
    queryKey,
    queryFn: ({ signal }) => api.getIssueRunFailures(wsId, signal),
    enabled: !!wsId,
    staleTime: 30_000,
    // No retry: this sits under the snapshot's key, which actions wait to have
    // read again. Backing off here would hold their buttons for seconds. The
    // next change of a run reads it again anyway.
    retry: false,
  });
}
