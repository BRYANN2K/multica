import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { factoryKeys } from "../factory/queries";
import { useWorkspaceId } from "../hooks";
import { issueKeys } from "../issues/queries";
import { projectKeys } from "../projects/queries";
import { deliveryClient } from "./client";
import { usePassDraftStore } from "./drafts";
import { deliveryKeys } from "./queries";
import type { FindingInput } from "../types/handoff";
import type { AskBackInput, DeliverySettings, PassInput, PrepareVersionInput } from "./types";

/** A new task, a moved one and new links: everything that lists them is read again. */
export function refreshAfterLink(qc: QueryClient, wsId: string) {
  void qc.invalidateQueries({ queryKey: deliveryKeys.all(wsId) });
  void qc.invalidateQueries({ queryKey: issueKeys.all(wsId) });
  void qc.invalidateQueries({ queryKey: factoryKeys.all(wsId) });
}

export function usePassIssue(issueId: string) {
  const wsId = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    // Offline it fails and says so, rather than passing the task later.
    networkMode: "always",
    mutationFn: (input: PassInput) => deliveryClient().passIssue(issueId, input),
    // Here, not at the call: the words are dropped even if the dialog is gone.
    onSuccess: () => usePassDraftStore.getState().clear(issueId, ["workflowId", "laneKey", "decided", "notChecked", "fields"]),
    onSettled: () => refreshAfterLink(qc, wsId),
  });
}

export function useAskBack(issueId: string) {
  const wsId = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: (input: AskBackInput) => deliveryClient().askBack(issueId, input),
    onSuccess: () => usePassDraftStore.getState().clear(issueId, ["question", "askedId"]),
    onSettled: () => refreshAfterLink(qc, wsId),
  });
}

/** The most findings one call takes. */
export const FINDINGS_PER_CALL = 50;

export function useMakeFindingTasks(issueId: string) {
  const wsId = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: (findings: FindingInput[]) => deliveryClient().makeFindingTasks(issueId, findings),
    onSettled: () => refreshAfterLink(qc, wsId),
  });
}

export function usePrepareVersion(projectId: string) {
  const wsId = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: (input: PrepareVersionInput) => deliveryClient().prepareVersion(projectId, input),
    onSettled: () => refreshAfterLink(qc, wsId),
  });
}

export function useSaveDelivery(projectId: string) {
  const wsId = useWorkspaceId();
  const qc = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: (settings: DeliverySettings) => deliveryClient().saveDelivery(projectId, settings),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: deliveryKeys.all(wsId) });
      void qc.invalidateQueries({ queryKey: projectKeys.all(wsId) });
    },
  });
}
