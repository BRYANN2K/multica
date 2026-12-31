"use client";

import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@multica/core/api";
import { agentTaskSnapshotOptions } from "@multica/core/agents";
import { useSetIssueLane } from "@multica/core/factory/mutations";
import { useWorkspaceId } from "@multica/core/hooks";
import { useUpdateIssue } from "@multica/core/issues/mutations";
import { useWorkspacePaths } from "@multica/core/paths";
import type { FactoryTask, UpdateIssueRequest, WorkflowLane } from "@multica/core/types";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Button } from "@multica/ui/components/ui/button";
import { ArrowUpRight, Milestone, Play, Square, UserRound } from "@multica/ui/icons";
import { ActorAvatar } from "../common/actor-avatar";
import { AssigneePicker } from "../issues/components/pickers/assignee-picker";
import { StatusPicker } from "../issues/components/pickers/status-picker";
import { AppLink } from "../navigation";
import { useT } from "../i18n";

/** What can be done on a task without leaving the factory. */
export function TaskActions({
  task,
  lanes,
  onFollow,
}: {
  task: FactoryTask;
  lanes: readonly WorkflowLane[];
  onFollow?: (task: FactoryTask) => void;
}) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const update = useUpdateIssue();
  const setLane = useSetIssueLane();
  const runs = useQuery(agentTaskSnapshotOptions(wsId));
  const active = (runs.data ?? []).filter((r) => r.issue_id === task.id && ["queued", "dispatched", "running", "waiting_local_directory", "deferred"].includes(r.status));
  const change = (patch: Partial<UpdateIssueRequest>) =>
    update.mutate({ id: task.id, ...patch }, { onError: () => toast.error(t(($) => $.sheet.move_failed)) });
  const start = () =>
    void api.rerunIssue(task.id).then(
      () => toast.success(t(($) => $.sheet.started, { id: task.identifier })),
      (error: unknown) => toast.error(error instanceof Error ? error.message : t(($) => $.sheet.start_failed)),
    );
  const stop = () =>
    void Promise.all(active.map((run) => api.cancelTask(task.id, run.id))).then(
      () => toast.success(t(($) => $.sheet.stopped, { id: task.identifier })),
      () => toast.error(t(($) => $.sheet.stop_failed)),
    );
  const runnable = task.assignee_type === "agent" || task.assignee_type === "squad";

  return (
    <div role="group" aria-label={t(($) => $.sheet.actions, { id: task.identifier })} className="flex min-w-0 flex-wrap items-center gap-1">
      <Button variant="ghost" size="xs" nativeButton={false} render={<AppLink href={paths.issueDetail(task.identifier as never)} />}>
        <ArrowUpRight aria-hidden />
        {t(($) => $.sheet.open)}
      </Button>
      {onFollow && (
        <Button variant="ghost" size="xs" onClick={() => onFollow(task)}>
          <Milestone aria-hidden />
          {t(($) => $.sheet.follow)}
        </Button>
      )}
      <AssigneePicker
        assigneeType={task.assignee_type ?? null}
        assigneeId={task.assignee_id ?? null}
        onUpdate={change}
        triggerRender={
          <Button variant="ghost" size="xs">
            {task.assignee_type && task.assignee_id ? (
              <ActorAvatar actorType={task.assignee_type} actorId={task.assignee_id} size="xs" profileLink={false} />
            ) : (
              <UserRound aria-hidden />
            )}
            {t(($) => $.sheet.assign)}
          </Button>
        }
      />
      <StatusPicker
        status={task.status_key}
        projectId={task.project_id}
        onUpdate={change}
        triggerRender={<Button variant="ghost" size="xs">{t(($) => $.sheet.move)}</Button>}
      />
      {active.length > 0 ? (
        <Button variant="ghost" size="xs" onClick={stop}>
          <Square aria-hidden />
          {t(($) => $.sheet.stop)}
        </Button>
      ) : (
        runnable && (
          <IconButton variant="ghost" size="icon-xs" label={t(($) => $.sheet.start)} onClick={start}>
            <Play className="size-3.5" />
          </IconButton>
        )
      )}
      {lanes.length > 1 && (
        <select
          aria-label={t(($) => $.sheet.set_lane)}
          value={task.lane_key ?? ""}
          onChange={(event) => setLane.mutate({ issueId: task.id, laneKey: event.target.value || null })}
          className="h-6 max-w-28 rounded-sm bg-transparent text-micro text-muted-foreground hover:text-foreground"
        >
          <option value="">{t(($) => $.sheet.lane)}</option>
          {lanes.map((lane) => (
            <option key={lane.key} value={lane.key}>{lane.name}</option>
          ))}
        </select>
      )}
    </div>
  );
}
