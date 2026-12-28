import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useWorkspaceId } from "../hooks";
import type { IssueMetadataValue } from "../types";
import { onIssueMetadataChanged } from "./ws-updaters";

/** Set one key of an issue's metadata. */
export function useSetIssueMetadata(issueId: string) {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  return useMutation({
    mutationFn: ({ key, value }: { key: string; value: IssueMetadataValue }) => api.setIssueMetadata(issueId, key, value),
    onSuccess: ({ metadata, issue_revision }) => onIssueMetadataChanged(qc, wsId, issueId, metadata, issue_revision),
  });
}
