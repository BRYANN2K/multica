import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useWorkspaceId } from "../hooks";
import type {
  AutomationRun,
  AutomationWatch,
  CreateAutomationDraftRequest,
  FindingPolicy,
  FindingPolicyPatch,
} from "../types/automation";
import type { ModelSetting } from "../types";
import { autopilotKeys } from "./queries";

export { FINDING_SEVERITIES } from "../types/automation";

/** The pause reason of an automation an agent prepared and nobody accepted. */
export const DRAFT_PAUSE_REASON = "draft";

// Under `autopilotKeys.all`, so every autopilot event reads them again.
export const automationKeys = {
  list: (wsId: string) => [...autopilotKeys.all(wsId), "watch"] as const,
  watch: (wsId: string, id: string) => [...automationKeys.list(wsId), id] as const,
  road: (wsId: string, id: string, studio?: string, lane?: string) =>
    [...autopilotKeys.all(wsId), "road", id, studio ?? null, lane ?? null] as const,
};

/** The last run of each automation. */
export function automationWatchListOptions(wsId: string) {
  return queryOptions({
    queryKey: automationKeys.list(wsId),
    queryFn: () => api.listAutomationWatch(wsId),
    enabled: !!wsId,
  });
}

/** The choices of one automation and its last runs, with their tasks. */
export function automationWatchOptions(wsId: string, id: string) {
  return queryOptions({
    queryKey: automationKeys.watch(wsId, id),
    queryFn: () => api.getAutomationWatch(wsId, id),
    enabled: !!wsId && !!id,
  });
}

/** The road of a task; `choice` tries a studio and a lane before they are saved. */
export function automationRoadOptions(wsId: string, id: string, choice: { studio?: string; lane?: string } = {}) {
  return queryOptions({
    queryKey: automationKeys.road(wsId, id, choice.studio, choice.lane),
    queryFn: () => api.getAutomationRoad(wsId, id, choice),
    enabled: !!wsId && !!id,
  });
}

/** Saved at the server before it shows, because the server may refuse the road. */
export function useSetFindingPolicy(autopilotId: string) {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  return useMutation({
    mutationFn: (patch: FindingPolicyPatch) => api.setFindingPolicy(wsId, autopilotId, patch),
    onSuccess: (policy: FindingPolicy) => {
      qc.setQueryData<AutomationWatch & { supported: boolean }>(automationKeys.watch(wsId, autopilotId), (old) =>
        old ? { ...old, policy } : old,
      );
    },
    // Settled once the saved road is read again, so the page never shows the old one in between.
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: automationKeys.watch(wsId, autopilotId) }),
        qc.invalidateQueries({ queryKey: [...autopilotKeys.all(wsId), "road", autopilotId] }),
      ]),
  });
}

/** The model of the automation's own runs; null follows its agent again. */
export function useSetAutomationModel(autopilotId: string) {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  return useMutation({
    mutationFn: (setting: ModelSetting | null) => api.setAutomationModel(wsId, autopilotId, setting),
    onSuccess: (model_setting) => {
      qc.setQueryData<AutomationWatch & { supported: boolean }>(automationKeys.watch(wsId, autopilotId), (old) =>
        old ? { ...old, model_setting } : old,
      );
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: automationKeys.watch(wsId, autopilotId) }),
  });
}

/** The project's word on automations whose tasks merge code with nobody on the way. */
export function useSetUnattendedMerge(projectId: string) {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  return useMutation({
    mutationFn: (allowed: boolean) => api.setUnattendedMerge(wsId, projectId, allowed),
    onSettled: () => void qc.invalidateQueries({ queryKey: [...autopilotKeys.all(wsId), "road"] }),
  });
}

/** An automation described in words: created switched off, for an agent to prepare. */
export function useCreateAutomationDraft() {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  return useMutation({
    mutationFn: (data: CreateAutomationDraftRequest) => api.createAutomationDraft(wsId, data),
    onSettled: () => void qc.invalidateQueries({ queryKey: autopilotKeys.all(wsId) }),
  });
}

/** What the last run came to, in the one word a list has room for. */
export type AutomationOutcome =
  | { kind: "tasks"; count: number }
  | { kind: "updated"; count: number }
  /** The run ended, looked, and found nothing. Never said of one that failed. */
  | { kind: "nothing" }
  | { kind: "over" }
  | { kind: "running" | "failed" | "skipped" | "done" | "prepared" | "never" | "unknown" };

/** How long an ended run may still be turning what it reported into tasks. */
const SETTLING_MS = 5 * 60_000;

export function automationOutcome(
  run: AutomationRun | null | undefined,
  mode: string,
  now = Date.now(),
): AutomationOutcome {
  if (!run) return { kind: "never" };
  if (run.status === "failed") return { kind: "failed" };
  if (run.status === "skipped") return { kind: "skipped" };
  if (run.status === "running") return { kind: "running" };
  if (run.status !== "completed" && run.status !== "issue_created") return { kind: "unknown" };
  if (run.draft) return { kind: "prepared" };
  const opened = run.tasks.filter((task) => task.outcome === "opened").length;
  const tasks = Math.max(opened, run.findings?.opened ?? 0);
  if (tasks > 0) return { kind: "tasks", count: tasks };
  if (run.findings) {
    if (run.findings.added > 0) return { kind: "updated", count: run.findings.added };
    return { kind: run.findings.reported > 0 ? "over" : "nothing" };
  }
  // Without a word on findings it never reads as having found nothing: what it
  // reported is still being dealt with, or it ran before findings were asked.
  const settling = mode === "findings" && now - Date.parse(run.completed_at ?? "") < SETTLING_MS;
  return { kind: settling ? "running" : "done" };
}
