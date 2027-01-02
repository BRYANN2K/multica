import { keepPreviousData, queryOptions, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { ApiError } from "../api/errors";
import { factoryKeys, retryServerErrors } from "../factory/queries";
import { useWorkspaceId } from "../hooks";
import { issueKeys } from "../issues/queries";
import type { Issue } from "../types";
import { SectionConflictSchema } from "./schema";

/**
 * Server state of a task's dossier. Its words are the task's description, so
 * the description's revision is part of the key: whoever writes, an event moves
 * the revision and the dossier is read again.
 */
export const dossierKeys = {
  all: (wsId: string, issueId: string) => ["dossier", wsId, issueId] as const,
  read: (wsId: string, issueId: string, stamp: string | number) => [...dossierKeys.all(wsId, issueId), "read", stamp] as const,
  versions: (wsId: string, issueId: string, key: string, version: string) =>
    [...dossierKeys.all(wsId, issueId), "versions", key, version] as const,
};

/** The start and the areas live in the metadata, which has no revision of its own here. */
const stampOf = (issue: Issue) =>
  `${issue.description_revision ?? issue.updated_at}:${issue.metadata?.dossier_start ?? ""}:${issue.metadata?.dossier_areas ?? ""}`;

export function issueDossierOptions(wsId: string, issue: Issue) {
  return queryOptions({
    queryKey: dossierKeys.read(wsId, issue.id, stampOf(issue)),
    queryFn: ({ signal }) => api.getIssueDossier(issue.id, signal),
    retry: retryServerErrors,
    // The words on screen stay while newer ones load.
    placeholderData: keepPreviousData,
  });
}

export function dossierVersionsOptions(wsId: string, issueId: string, key: string, version: string) {
  return queryOptions({
    queryKey: dossierKeys.versions(wsId, issueId, key, version),
    queryFn: ({ signal }) => api.getDossierVersions(issueId, key, signal),
    retry: retryServerErrors,
  });
}

/** The section as it is, when a write was refused because it had changed. */
export function sectionConflict(error: unknown): { content: string; version: string } | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const parsed = SectionConflictSchema.safeParse(error.body);
  return parsed.success ? parsed.data : null;
}

function reread(qc: QueryClient, wsId: string, issueId: string) {
  void qc.invalidateQueries({ queryKey: dossierKeys.all(wsId, issueId) });
  void qc.invalidateQueries({ queryKey: issueKeys.detail(wsId, issueId) });
}

/** Writes one section over the version that was read. Rejects with `section_changed` when it moved. */
export function useWriteDossierSection(issueId: string) {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  return useMutation({
    mutationFn: ({ key, ...data }: { key: string; content: string; base_version: string }) =>
      api.writeDossierSection(issueId, key, data),
    onSettled: () => reread(qc, wsId, issueId),
  });
}

/** An objection to a section, or its settling. Neither needs the version read: nothing written is replaced. */
export function useObjectToDossierSection(issueId: string) {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  return useMutation({
    mutationFn: ({ key, ...data }: { key: string } & ({ text: string } | { settle: number })) => api.objectToDossierSection(issueId, key, data),
    onSettled: () => reread(qc, wsId, issueId),
  });
}

/** Lays the dossier out as another starting point does; nothing written is removed. */
export function useSetDossierStart(issueId: string) {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  return useMutation({
    mutationFn: (data: { key: string; areas?: string[] }) => api.setDossierStart(issueId, data),
    onSettled: () => {
      reread(qc, wsId, issueId);
      void qc.invalidateQueries({ queryKey: factoryKeys.all(wsId) });
    },
  });
}
