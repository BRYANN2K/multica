"use client";

import { useCallback, useState, type ReactNode } from "react";
import { useDndContext } from "@dnd-kit/core";
import { useWorkspaceId } from "@multica/core/hooks";
import { defaultWorkflow, useIssueWorkflows, workflowStep } from "@multica/core/issue-workflows";
import type { IssueStatus } from "@multica/core/types";
import { ActorAvatar } from "../../../common/actor-avatar";
import { stepHandlerActor } from "../../../workflows/step-handler";
import { useColumnWorkflow } from "../../utils/workflow-columns";
import { statusGroupId } from "../../utils/drag-utils";
import { useStepLabel } from "../../utils/step-label";
import type { BoardColumnGroup } from "../board-column";
import { useWindowBoard } from "./board-context";
import { runningTask } from "./facts";
import { FoldedColumn } from "./folded-column";
import { StepLine } from "./step-line";
import type { StepLineItem, StepTone } from "./step-line-layout";

/** Who takes a card at this step, above a workspace column. */
export function WindowStepHandler({ status }: { status: string }) {
  const { workflows } = useIssueWorkflows(useWorkspaceId());
  const actor = stepHandlerActor(workflowStep(defaultWorkflow(workflows), status) ?? undefined, null);
  return actor ? <ActorAvatar actorType={actor.type} actorId={actor.id} size="sm" enableHoverCard profileLink={false} /> : null;
}

/** The status columns under the line of steps, the empty ones folded. */
export function WindowColumns({
  groups,
  columns,
  totals,
  projectId,
  renderColumn,
}: {
  groups: BoardColumnGroup[];
  columns: Record<string, string[]>;
  /** Server count of a column, undefined until it was read. */
  totals: (status: IssueStatus) => number | undefined;
  projectId?: string;
  renderColumn: (group: BoardColumnGroup) => ReactNode;
}) {
  const wsId = useWorkspaceId();
  const board = useWindowBoard();
  const { workflow } = useColumnWorkflow(wsId, projectId, false);
  const labelOf = useStepLabel(wsId, projectId ? workflow : null);
  const dragging = !!useDndContext().active;
  // The folded set as it was when a card was picked up: no column moves under a drag.
  const [held, setHeld] = useState<ReadonlySet<string> | null>(null);
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(() => new Set());
  const unfold = useCallback((id: string) => setUnfolded((ids) => (ids.has(id) ? ids : new Set(ids).add(id))), []);

  const read = groups.map((group) => {
    const ids = columns[group.id] ?? [];
    const total = group.status ? totals(group.status) : undefined;
    return { group, ids, total: total ?? ids.length, known: total !== undefined || ids.length > 0 };
  });
  // A board with nothing on it keeps its columns: there is nothing to make room for.
  const some = read.some((column) => column.total > 0);
  const folds = (column: (typeof read)[number]) =>
    some && column.known && column.total === 0 && column.ids.length === 0 && !unfolded.has(column.group.id);
  if (dragging && !held) setHeld(new Set(read.filter(folds).map((column) => column.group.id)));
  if (!dragging && held) setHeld(null);
  const shown = read.map((column) => ({
    ...column,
    folded: dragging && held ? held.has(column.group.id) : folds(column),
  }));

  const present = new Set(groups.map((group) => group.id));
  const items: StepLineItem[] = shown.map(({ group, ids, total, folded }) => {
    const back = group.status ? workflowStep(workflow, group.status)?.back_status_key : null;
    const backKey = back ? statusGroupId(back as IssueStatus) : null;
    const tone: StepTone =
      total === 0
        ? "empty"
        : ids.some((id) => board?.cardById.get(id)?.ask)
          ? "you"
          : ids.some((id) => runningTask(board?.plan.tasksByIssue.get(id)))
            ? "agent"
            : "idle";
    return {
      key: group.id,
      label: group.status ? labelOf(group.status) : group.title,
      tone,
      folded,
      backKey: backKey && present.has(backKey) ? backKey : null,
    };
  });

  return (
    <div className="flex w-max min-w-full shrink-0 flex-col">
      <StepLine items={items} />
      <div className="flex min-h-0 flex-1 gap-2">
        {shown.map(({ group, total, folded }, index) =>
          folded ? (
            <FoldedColumn key={group.id} id={group.id} label={items[index]!.label} count={total} onUnfold={unfold} />
          ) : (
            renderColumn(group)
          ),
        )}
      </div>
    </div>
  );
}
