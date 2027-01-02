// From issues to tasks. No agent starts by itself: a task waits in the first
// step that parks it, unless the person asks for the next one.

import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@multica/core/api";
import { ticketKind } from "@multica/core/factory/ticket-kind";
import { pipelineStudios } from "@multica/core/factory/tracks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { defaultWorkflow, issueWorkflowListOptions, resolveProjectWorkflow, workflowAllowsStatus } from "@multica/core/issue-workflows/queries";
import { useWorkspaceId } from "@multica/core/hooks";
import { useCreateIssue } from "@multica/core/issues/mutations";
import { entryStep } from "@multica/core/projects/plan";
import type { FactoryStep, FactoryWorkflow, Issue, IssueMetadataValue, Project, StartingPoint } from "@multica/core/types";
import { useT } from "@multica/views/i18n";
import type { ForkOpenTicket } from "@shared/fork-tickets";
import { explain } from "../shared/known-errors";
import { ticketKey } from "../tickets/ticket-model";
import { useRefreshOpenTickets } from "../tickets/ticket-queries";
import { highestPriority, taskText, type LinkedTask } from "./tracker-model";
import { trackerTasksOptions } from "./use-tracker";

/** What the server takes when no step is named. */
const USUAL_STATUS = "todo";

/**
 * Where a new task of this project waits, and the step that comes next. A
 * `studio` of the project's pipeline has steps of its own; until one is chosen
 * it is the one the `labels` of the issue name, else the first.
 */
export function useFirstSteps(project: Project | null, studio?: string | null, labels?: readonly string[]) {
  const wsId = useWorkspaceId();
  const { isParked } = useIssueStatuses(wsId);
  const { data: workflows, isPending } = useQuery(issueWorkflowListOptions(wsId));
  const studios = useMemo(() => pipelineStudios(workflows as FactoryWorkflow[] | undefined, project), [workflows, project]);
  const kind = studio === undefined || !labels ? null : ticketKind(studios, labels);
  const chosen = studio === undefined ? undefined : (studios.find(({ key }) => key === studio) ?? kind?.studio ?? studios[0]);
  // In another studio than the one they name, the labels say nothing of how to begin.
  const point = kind && kind.studio === chosen ? kind.point : null;
  const workflow = chosen?.workflow ?? (project ? resolveProjectWorkflow(workflows, project) : defaultWorkflow(workflows));
  const lane = point?.lane_key;
  const road = workflow && lane ? { ...workflow, steps: workflow.steps.filter((step) => !(step as FactoryStep).lane_keys?.length || (step as FactoryStep).lane_keys!.includes(lane)) } : workflow;
  const next = entryStep(road, isParked);
  const withAgent = (step: FactoryStep | null | undefined) => (step?.handler?.type === "agent" && step.handler.id ? { status: step.status_key, agentId: step.handler.id } : null);
  const parked = workflow?.steps.find(({ status_key }) => isParked(status_key))?.status_key;
  return {
    /** Made before that is known, a task could start its agent. */
    ready: !isPending,
    // A workflow where nothing waits still has to be entered by one of its steps.
    waits: parked ?? (workflowAllowsStatus(workflow, USUAL_STATUS) ? undefined : workflow?.steps[0]?.status_key),
    /** The studios a task can start in; none without a pipeline. */
    studios,
    studio: chosen ?? null,
    /** What the labels of the issue say it is, and where that begins. */
    kind,
    point,
    /** The workflow the task follows, which names its steps. */
    workflow,
    next: withAgent(next),
    /** Where a discussion begins: the first step an agent holds, past the person's own. */
    talk: withAgent(road?.steps.find((step) => !isParked(step.status_key) && withAgent(step))),
  };
}

export interface MakeTasks {
  /** One task for each. */
  tasks: { title: string; tickets: ForkOpenTicket[] }[];
  projectId: string | null;
  /** The studio's workflow it follows, instead of its project's. */
  workflowId?: string;
  /** The starting point it begins from, in that workflow. */
  point?: StartingPoint | null;
  /** Step it waits in. */
  waits?: string;
  /** Step to go to at once, which starts its agent. */
  startIn?: string;
  /** Also give the issues to the person, in their tracker. */
  take: boolean;
}

interface Made {
  tasks: Issue[];
  /** Issues that could not be linked, or taken. */
  failed: { id: string; error: Error }[];
}

/** A start that asks for something first only gives its lane: nobody answered it here. */
const beginsFrom = (point: StartingPoint) =>
  point.fields?.some((field) => field.required)
    ? { ...(point.lane_key ? { lane_key: point.lane_key } : {}) }
    : { start: { key: point.key } };

const asError = (error: unknown) => (error instanceof Error ? error : new Error(String(error)));

export function useMakeTasks() {
  const { t } = useT("workbench");
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  const create = useCreateIssue();
  const refreshTickets = useRefreshOpenTickets();
  const failure = useTellFailures();

  /** Shown as a task at once, before the list is read again. */
  const show = (task: LinkedTask) =>
    qc.setQueryData(trackerTasksOptions(wsId).queryKey, (tasks) =>
      tasks && [task as Issue, ...tasks.filter(({ id }) => id !== task.id)],
    );

  return useMutation({
    mutationFn: async ({ tasks, projectId, workflowId, point, waits, startIn, take }: MakeTasks): Promise<Made> => {
      const made: Made = { tasks: [], failed: [] };
      for (const { title, tickets } of tasks) {
        const task = await create.mutateAsync({
          title,
          description: taskText(tickets, t(($) => $.tracker.quoted_note)),
          priority: highestPriority(tickets),
          ...(projectId ? { project_id: projectId } : {}),
          ...(workflowId ? { workflow_id: workflowId } : {}),
          ...(point ? beginsFrom(point) : {}),
          ...(waits ? { status: waits } : {}),
          // Made in the very step to start, it is never moved there.
          suppress_run: !startIn || startIn !== waits,
        });
        made.tasks.push(task);
        const metadata = await linkTickets(task, tickets, made.failed);
        if (startIn && startIn !== waits) {
          await api.updateIssue(task.id, { status: startIn }).catch((error) => made.failed.push({ id: task.identifier, error: asError(error) }));
        }
        show({ ...task, metadata, status: startIn ?? task.status });
        if (take) {
          for (const { provider, id } of tickets) {
            await window.desktopAPI.forkWorkbench.tickets
              .take({ provider, id })
              .catch((error) => made.failed.push({ id, error: asError(error) }));
          }
        }
      }
      return made;
    },
    onSuccess: ({ failed }) => failure(failed),
    onError: (error) => void toast.error(t(($) => $.tracker.not_made), { description: explain(t, error) }),
    onSettled: (_made, _error, { take }) => {
      void qc.invalidateQueries({ queryKey: trackerTasksOptions(wsId).queryKey });
      if (take) refreshTickets();
    },
  });
}

async function linkTickets(task: Pick<Issue, "id" | "metadata">, tickets: readonly ForkOpenTicket[], failed: Made["failed"]) {
  let metadata: Record<string, IssueMetadataValue> = { ...task.metadata };
  for (const ticket of tickets) {
    try {
      ({ metadata } = await api.setIssueMetadata(task.id, ticketKey(ticket), ticket.url));
    } catch (error) {
      failed.push({ id: ticket.id, error: asError(error) });
    }
  }
  return metadata;
}

function useTellFailures() {
  const { t } = useT("workbench");
  return (failed: Made["failed"]) => {
    if (failed.length === 0) return;
    toast.error(t(($) => $.tracker.not_all, { tickets: failed.map(({ id }) => id).join(", ") }), {
      description: explain(t, failed[0]!.error),
    });
  };
}

/** Give issues to someone where they live: to the person signed in, or to one of a tracker's people. */
export function useAssignTickets() {
  const refreshTickets = useRefreshOpenTickets();
  const failure = useTellFailures();
  return useMutation({
    mutationFn: async ({ tickets, to }: { tickets: readonly ForkOpenTicket[]; to: string | null }) => {
      const failed: Made["failed"] = [];
      for (const { provider, id } of tickets) {
        const { take, update } = window.desktopAPI.forkWorkbench.tickets;
        await (to === null ? take({ provider, id }) : update({ provider, id }, { assigneeId: to })).catch((error) =>
          failed.push({ id, error: asError(error) }),
        );
      }
      return failed;
    },
    onSuccess: (failed) => failure(failed),
    onSettled: refreshTickets,
  });
}

/** Add issues to a task that exists. */
export function useLinkToTask() {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  const failure = useTellFailures();
  return useMutation({
    mutationFn: async ({ task, tickets }: { task: LinkedTask; tickets: ForkOpenTicket[] }) => {
      const failed: Made["failed"] = [];
      const metadata = await linkTickets(task, tickets, failed);
      qc.setQueryData(trackerTasksOptions(wsId).queryKey, (tasks) =>
        tasks?.map((one) => (one.id === task.id ? { ...one, metadata } : one)),
      );
      return failed;
    },
    onSuccess: (failed) => failure(failed),
    onSettled: () => void qc.invalidateQueries({ queryKey: trackerTasksOptions(wsId).queryKey }),
  });
}
