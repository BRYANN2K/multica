"use client";

// Where a task goes through its workflow: the lane it follows, and the hold
// that stops it once a step has sent it back too often.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@multica/core/api";
import { issueCardFactsOptions } from "@multica/core/factory/card-facts";
import { useSetIssueLane } from "@multica/core/factory/mutations";
import { factoryKeys } from "@multica/core/factory/queries";
import { useWorkspaceId } from "@multica/core/hooks";
import { inboxKeys } from "@multica/core/inbox/queries";
import { useIssueWorkflows } from "@multica/core/issue-workflows";
import { issueKeys } from "@multica/core/issues/queries";
import type { FactoryWorkflow, Issue, IssueStatus, WorkflowLane } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { Button } from "@multica/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { AlertTriangle, ChevronDown } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../i18n";
import { useStatusLabel } from "../utils/status-label";
import { useColumnWorkflow } from "../utils/workflow-columns";

type Flowing = Pick<Issue, "id" | "project_id" | "workflow_id" | "lane_key">;

/** The workflow a task follows: its own, or else its project's. */
export function useTaskWorkflow(issue: Pick<Issue, "project_id" | "workflow_id">): FactoryWorkflow | null {
  const wsId = useWorkspaceId();
  const { workflows } = useIssueWorkflows(wsId);
  const { workflow } = useColumnWorkflow(wsId, issue.project_id, false);
  const own = issue.workflow_id ? workflows.find((w) => w.id === issue.workflow_id) : undefined;
  return (own ?? workflow) as FactoryWorkflow | null;
}

/** The lane a task is on; a task nobody sorted follows the default one. */
export function laneOf(workflow: FactoryWorkflow | null, issue: Pick<Issue, "lane_key">): WorkflowLane | undefined {
  const lanes = workflow?.lanes ?? [];
  const key = issue.lane_key ?? workflow?.default_lane_key;
  return lanes.find((lane) => lane.key === key) ?? lanes[0];
}

/** The lane, and the menu that changes it. Nothing for a workflow without lanes. */
export function LanePicker({ issue, className }: { issue: Flowing; className?: string }) {
  const { t } = useT("tasks");
  const workflow = useTaskWorkflow(issue);
  const lane = laneOf(workflow, issue);
  const set = useSetIssueLane();
  if (!lane) return null;
  const choose = (laneKey: string) =>
    set
      .mutateAsync({ issueId: issue.id, laneKey })
      .catch((error: unknown) =>
        toast.error(t(($) => $.lane.failed), { description: error instanceof Error ? error.message : undefined }),
      );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            data-slot="task-lane"
            disabled={set.isPending}
            aria-label={t(($) => $.lane.label, { name: lane.name })}
            className={cn(
              "flex min-w-0 cursor-pointer items-center gap-1 rounded-xs text-left focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring disabled:opacity-60",
              className,
            )}
          />
        }
      >
        <span className="truncate">{lane.name}</span>
        <ChevronDown aria-hidden className="size-3 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-w-72">
        <DropdownMenuRadioGroup value={lane.key} onValueChange={(key) => void choose(String(key))}>
          {(workflow?.lanes ?? []).map((option) => (
            <DropdownMenuRadioItem key={option.key} value={option.key}>
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{option.name}</span>
                {option.rule ? <span className="line-clamp-2 text-caption text-muted-foreground">{option.rule}</span> : null}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function useTaskHold(wsId: string, issueId: string) {
  const { data } = useQuery(issueCardFactsOptions(wsId, wsId && issueId ? [issueId] : []));
  return data?.byId.get(issueId)?.hold ?? null;
}

export function useReleaseIssueHold() {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  return useMutation({
    mutationFn: (issueId: string) => api.releaseIssueHold(issueId),
    onSettled: (_data, _error, issueId) => {
      void qc.invalidateQueries({ queryKey: issueKeys.detail(wsId, issueId) });
      void qc.invalidateQueries({ queryKey: factoryKeys.all(wsId) });
      void qc.invalidateQueries({ queryKey: inboxKeys.list(wsId) });
    },
  });
}

/** The button that lets a held task go on. */
export function ReleaseButton({ issueId, onReleased }: { issueId: string; onReleased?: () => void }) {
  const { t } = useT("tasks");
  const release = useReleaseIssueHold();
  return (
    <Button
      type="button"
      size="sm"
      disabled={release.isPending}
      onClick={() =>
        void release
          .mutateAsync(issueId)
          .then(onReleased)
          .catch((error: unknown) =>
            toast.error(t(($) => $.hold.failed), { description: error instanceof Error ? error.message : undefined }),
          )
      }
    >
      {t(($) => $.hold.release)}
    </Button>
  );
}

/** Why a held task stands still, in plain words, and the way out of it. */
export function HoldNotice({ issueId }: { issueId: string }) {
  const { t } = useT("tasks");
  const wsId = useWorkspaceId();
  const hold = useTaskHold(wsId, issueId);
  const statusLabel = useStatusLabel(wsId);
  const { getActorName } = useActorName();
  const { t: model } = useT("model");
  if (!hold || (hold.reason !== "returns_limit" && hold.reason !== "no_model")) return null;
  const returns = hold.reason === "returns_limit";
  return (
    <div data-slot="task-hold" role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-warning p-3">
      <AlertTriangle aria-hidden className="size-4 shrink-0 self-start text-warning" />
      <div className="min-w-0 flex-1 basis-60">
        <p className="text-body font-medium text-foreground">
          {returns
            ? t(($) => $.hold.why, { count: hold.returns, step: statusLabel(hold.status_key as IssueStatus) })
            : model(($) => $.setting.hold.why)}
        </p>
        <p className="text-caption text-muted-foreground">
          {[
            returns ? t(($) => $.hold.limit, { count: hold.max_returns }) : model(($) => $.setting.hold.limit),
            hold.person_id ? t(($) => $.hold.told, { name: getActorName("member", hold.person_id) }) : "",
          ]
            .filter(Boolean)
            .join(" ")}
        </p>
      </div>
      <ReleaseButton issueId={issueId} />
    </div>
  );
}
