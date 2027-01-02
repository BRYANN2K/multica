"use client";

import { useMemo } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { api } from "@multica/core/api";
import { paletteColor } from "@multica/core/appearance";
import { useAuthStore } from "@multica/core/auth";
import { factoryKeys, projectPipelineOptions } from "@multica/core/factory/queries";
import { orderByStep, taskHolder } from "@multica/core/factory/task-steps";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows";
import type { FactoryTask, FactoryWorkflow } from "@multica/core/types";
import { useFactoryLive, useFactoryNames } from "../../factory/use-factory";
import { useT } from "../../i18n";
import type { StripTask } from "./task-strip";

/** The most the live read lists on one step. */
const PER_STEP = 100;
const PAGE = 200;
/** A bound on reading a list to its end: 5,000 tasks. */
const MAX_PAGES = 25;
const NO_WORKFLOW: Pick<FactoryWorkflow, "id" | "is_default" | "steps"> = { id: "", is_default: false, steps: [] };

/** The open tasks of one studio of one project, kept live by the factory's queries. */
export function useStudioStrip(projectId: string, workflowId: string) {
  const wsId = useWorkspaceId();
  const { t } = useT("factory");
  const me = useAuthStore((s) => s.user?.id) ?? null;
  const list = useQuery(issueWorkflowListOptions(wsId));
  const workflow = list.data?.find((w) => w.id === workflowId) as FactoryWorkflow | undefined;
  const names = useFactoryNames(workflow);
  const pipeline = useQuery(projectPipelineOptions(wsId, projectId)).data;
  const live = useFactoryLive(workflow ?? NO_WORKFLOW, { projectId, perStep: PER_STEP });

  const keys = (workflow?.steps ?? []).map((s) => s.status_key);
  const open = (status: string) => !["done", "closed"].includes(names.statusOf(status).category);
  // The live read lists a bounded number per step: a fuller step is read whole.
  const full = (live.data?.steps ?? []).filter((s) => open(s.status_key) && s.total > s.tasks.length);
  const lost = live.data?.lost ?? 0;
  const pages = useQueries({
    queries: [...full.map((s) => s.status_key), ...(lost > 0 ? [""] : [])].map((statusKey) => ({
      // Under the factory's task lists, so the events that move tasks refresh it.
      queryKey: [...factoryKeys.taskLists(wsId), workflowId, { whole: statusKey, projectId }],
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const tasks: FactoryTask[] = [];
        let cursor: string | null = null;
        for (let page = 0; page < MAX_PAGES; page++) {
          const res: Awaited<ReturnType<typeof api.listFactoryTasks>> = await api.listFactoryTasks(
            wsId,
            workflowId,
            { statusKey: statusKey || undefined, projectId, limit: PAGE },
            cursor,
            signal,
          );
          tasks.push(...res.tasks);
          cursor = res.next_cursor;
          if (!cursor) break;
        }
        return { statusKey, tasks };
      },
      staleTime: 30_000,
    })),
  });

  const whole = new Map(pages.flatMap((p) => (p.data ? [[p.data.statusKey, p.data.tasks] as const] : [])));
  const tasks = useMemo(
    () => {
      if (!workflow || !live.data) return null;
      const listed = live.data.steps.flatMap((s) => (open(s.status_key) ? (whole.get(s.status_key) ?? s.tasks) : []));
      // Tasks left on a status the workflow no longer lists are still open.
      const strays = (whole.get("") ?? []).filter((task) => !keys.includes(task.status_key) && open(task.status_key));
      // A task that moved between two reads is listed once.
      return [...new Map([...listed, ...strays].map((task) => [task.id, task])).values()];
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the stamps stand for the pages
    [workflow, live.data, pages.map((p) => p.dataUpdatedAt).join(), names],
  );

  const bar = keys.filter((k) => !["backlog", "blocked", "cancelled"].includes(k));
  const items: StripTask[] | null =
    tasks &&
    orderByStep(tasks, keys).map((task) => {
      const { holder } = taskHolder({
        state: task.state,
        assigneeType: task.assignee_type,
        assigneeId: task.assignee_id,
        runningAgentId: task.state === "working" ? task.running_agent_id : null,
        me,
      });
      return {
        id: task.id,
        identifier: task.identifier,
        title: task.title,
        stepName: names.statusOf(task.status_key).name,
        step: bar.indexOf(task.status_key),
        failed: task.state === "failed",
        working: task.state === "working",
        holder: !holder
          ? null
          : holder.kind === "you"
            ? { you: true, name: t(($) => $.bar.you) }
            : { actor: { type: holder.kind, id: holder.id }, name: names.actorOf(holder.kind, holder.id).name },
      };
    });

  const studio = pipeline?.studios.find((s) => s.workflow_id === workflowId);
  return {
    studio: studio?.name || workflow?.name || "",
    color: paletteColor(studio?.color) || undefined,
    stepCount: bar.length,
    tasks: items,
    isError: list.isError || live.isError || pages.some((p) => p.isError),
    refetch: () => {
      live.refetch();
      for (const page of pages) void page.refetch();
    },
  };
}
