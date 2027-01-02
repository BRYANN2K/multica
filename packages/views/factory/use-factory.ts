"use client";

import { useMemo, useRef } from "react";
import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
import { api } from "@multica/core/api";
import { agentTaskSnapshotOptions } from "@multica/core/agents";
import { factoryLiveOptions } from "@multica/core/factory/queries";
import { stepLook, type NamedSteps } from "@multica/core/factory/step-name";
import { useWorkspaceId } from "@multica/core/hooks";
import { inboxListOptions } from "@multica/core/inbox/queries";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { issueKeys } from "@multica/core/issues/queries";
import { projectListOptions } from "@multica/core/projects/queries";
import type { FactoryLive, FactoryWorkflow, Project } from "@multica/core/types";
import { agentListOptions, memberListOptions, squadListOptions } from "@multica/core/workspace/queries";
import { useStatusLabel } from "../issues/utils/status-label";
import { useT } from "../i18n";
import { liveFromIssues, type StepIssues } from "./live";
import { buildModel, type FactoryModel, type ModelWords, type StatusInfo, type ActorInfo } from "./model";

const EMPTY: never[] = [];

/** The projects whose work runs through a workflow. */
export function projectsOf(workflow: Pick<FactoryWorkflow, "id" | "is_default">, projects: readonly Project[]): Project[] {
  return projects.filter((p) => (p.workflow_id ? p.workflow_id === workflow.id : workflow.is_default));
}

/**
 * Who and what a map names, resolved against the workspace. With a workflow,
 * its steps are named and drawn as it says; `labelOf` is always the status.
 */
export function useFactoryNames(workflow?: NamedSteps) {
  const wsId = useWorkspaceId();
  const catalog = useIssueStatuses(wsId);
  const labelOf = useStatusLabel(wsId);
  const agents = useQuery(agentListOptions(wsId));
  const members = useQuery(memberListOptions(wsId));
  const squads = useQuery(squadListOptions(wsId));
  const { t } = useT("factory");
  const agentList = agents.data ?? EMPTY;
  const memberList = members.data ?? EMPTY;
  const squadList = squads.data ?? EMPTY;
  const ready = agents.isSuccess && members.isSuccess && squads.isSuccess;
  return useMemo(() => {
    const statusOf = (key: string): StatusInfo => {
      const entry = catalog.entryOf(key);
      return stepLook(workflow, key, {
        name: labelOf(key),
        category: catalog.categoryOf(key),
        color: catalog.colorOf(key) ?? null,
        icon: catalog.iconOf(key) ?? null,
        missing: !catalog.isPending && !catalog.isError && !entry && !["backlog", "todo", "in_progress", "in_review", "blocked", "done", "cancelled"].includes(key),
      });
    };
    const actorOf = (type: "agent" | "squad" | "member", id: string): ActorInfo => {
      const found =
        type === "agent"
          ? agentList.find((a) => a.id === id && !a.archived_at)
          : type === "squad"
            ? squadList.find((s) => s.id === id && !s.archived_at)
            : memberList.find((m) => m.user_id === id);
      if (found) return { name: found.name, missing: false };
      if (!ready) return { name: "", missing: false };
      return { name: t(($) => $.gone[type]), missing: true };
    };
    return { statusOf, actorOf, labelOf, catalog, agents: agentList, members: memberList, squads: squadList, ready };
  }, [workflow, catalog, labelOf, agentList, memberList, squadList, ready, t]);
}

export function useModelWords(): ModelWords {
  const { t } = useT("factory");
  return useMemo(
    () => ({
      checksPass: t(($) => $.line.checks_pass),
      checksFail: t(($) => $.line.checks_fail),
      returnsAtMost: (count: number) => t(($) => $.line.returns_at_most, { count }),
      published: t(($) => $.line.published),
    }),
    [t],
  );
}

export function useFactoryModel(workflow: Pick<FactoryWorkflow, "steps" | "lanes" | "zones" | "default_lane_key" | "merged_status_key" | "released_status_key">): FactoryModel {
  const names = useFactoryNames(workflow);
  const words = useModelWords();
  return useMemo(() => buildModel(workflow, names.statusOf, names.actorOf, words), [workflow, names, words]);
}

export interface Live {
  data: FactoryLive | null;
  /** The server has no factory endpoints: numbers come from the loaded lists. */
  partial: boolean;
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
}

export function useFactoryLive(
  workflow: Pick<FactoryWorkflow, "id" | "is_default" | "steps">,
  { projectId, days, perStep = 40 }: { projectId?: string; days?: number; perStep?: number },
): Live {
  const wsId = useWorkspaceId();
  const server = useQuery({
    ...factoryLiveOptions(wsId, workflow.id, { projectId, days, perStep }),
    placeholderData: keepPreviousData,
    enabled: Boolean(wsId && workflow.id),
  });
  const old = server.data?.supported === false;
  const projects = useQuery({ ...projectListOptions(wsId), enabled: old });
  const scope = useMemo(() => {
    if (projectId) return { project_id: projectId };
    return { project_ids: projectsOf(workflow, projects.data ?? []).map((p) => p.id), include_no_project: workflow.is_default };
  }, [projectId, projects.data, workflow]);
  // A workflow no project uses has no tasks; an empty project list would ask for all.
  const nobody = !projectId && "project_ids" in scope && scope.project_ids!.length === 0 && !scope.include_no_project;
  const keys = useMemo(() => workflow.steps.map((s) => s.status_key).filter((k) => !k.startsWith("new:")), [workflow.steps]);
  const lists = useQueries({
    queries: keys.map((key) => ({
      queryKey: [...issueKeys.all(wsId), "factory", key, scope],
      queryFn: async (): Promise<StepIssues> => {
        if (nobody) return { status_key: key, issues: [], total: 0 };
        const res = await api.listIssues({ status: key, limit: 50, ...scope });
        return { status_key: key, issues: res.issues, total: res.total };
      },
      enabled: old && (Boolean(projectId) || projects.isSuccess),
      staleTime: 15_000,
    })),
  });
  const runs = useQuery({ ...agentTaskSnapshotOptions(wsId), enabled: old });
  const inbox = useQuery({ ...inboxListOptions(wsId), enabled: old });
  const stamp = lists.map((l) => l.dataUpdatedAt).join();
  const built = useMemo(() => {
    if (!old || lists.some((l) => !l.data)) return null;
    const waiting = new Set((inbox.data ?? []).flatMap((i) => (i.type === "agent_question" && i.issue_id && !i.read ? [i.issue_id] : [])));
    return liveFromIssues({ workflowId: workflow.id, steps: workflow.steps, lists: lists.map((l) => l.data!), runs: runs.data ?? EMPTY, waiting, perStep });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `stamp` stands for the lists
  }, [old, stamp, runs.data, inbox.data, workflow, perStep]);

  const data = old ? built : server.data?.workflow_id === workflow.id ? server.data : null;
  const refetch = useRef(() => {});
  refetch.current = () => {
    void server.refetch();
    if (old) for (const list of lists) void list.refetch();
  };
  return {
    data,
    partial: old,
    isLoading: !data && (server.isLoading || (old && lists.some((l) => l.isLoading))),
    isError: server.isError || (old && lists.some((l) => l.isError)),
    refetch: useMemo(() => () => refetch.current(), []),
  };
}
