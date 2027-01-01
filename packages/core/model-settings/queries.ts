import { queryOptions } from "@tanstack/react-query";
import { api } from "../api";
import { factoryKeys, retryServerErrors } from "../factory/queries";

/** The models chosen for one task. Only asked of a server that keeps them. */
export function issueModelSettingsOptions(wsId: string, issueId: string) {
  return queryOptions({
    queryKey: factoryKeys.modelSettings(wsId, issueId),
    queryFn: ({ signal }) => api.getIssueModelSettings(issueId, signal),
    enabled: !!issueId,
    staleTime: 30_000,
    retry: retryServerErrors,
  });
}
