/**
 * The pipeline drawn as tracks: one line per task, one column per studio of the
 * project's pipeline, one mark per step of each studio. Pure: studios, steps and
 * lanes are whatever the workflows say, and a studio a task went through is
 * known only by a link to the task that was there.
 */

import type { FactoryStep, FactoryWorkflow, Issue, Project } from "../types";
import { ASIDE, takes, taskSteps, type TaskStepState, type TaskStepsInput } from "./task-steps";

export interface Studio {
  /** The pipeline's step, which is a status key. */
  key: string;
  workflow: FactoryWorkflow;
}

/** The studios of a project's pipeline, in its order; none without a pipeline. */
export function pipelineStudios(
  workflows: readonly FactoryWorkflow[] | undefined,
  project: Pick<Project, "pipeline_workflow_id"> | null | undefined,
): Studio[] {
  const pipeline = workflows?.find((w) => w.id === project?.pipeline_workflow_id);
  return (pipeline?.steps ?? []).flatMap((step) => {
    const workflow = step.child_workflow_id ? workflows!.find((w) => w.id === step.child_workflow_id) : undefined;
    return workflow ? [{ key: step.status_key, workflow }] : [];
  });
}

/** The workflow a task follows: its own, else its project's, else the default. */
export function taskWorkflow(
  workflows: readonly FactoryWorkflow[] | undefined,
  project: Pick<Project, "workflow_id"> | null | undefined,
  issue: Pick<Issue, "workflow_id">,
): FactoryWorkflow | null {
  const named = (id: string | null | undefined) => (id ? workflows?.find((w) => w.id === id) : undefined);
  return named(issue.workflow_id) ?? named(project?.workflow_id) ?? workflows?.find((w) => w.is_default) ?? null;
}

export interface TrackColumn {
  /** The pipeline's step that names the studio; "" for a column that is none. */
  key: string;
  /** Null for the tasks outside every studio, each drawn with its own workflow. */
  workflow: FactoryWorkflow | null;
  studio: boolean;
}

/**
 * One column per studio. Without a pipeline, the project's one workflow. Tasks
 * that sit in no studio get one more column at the end.
 */
export function trackColumns(
  workflows: readonly FactoryWorkflow[] | undefined,
  project: Pick<Project, "workflow_id" | "pipeline_workflow_id"> | null | undefined,
  issues: readonly Pick<Issue, "workflow_id">[],
): TrackColumn[] {
  const studios = pipelineStudios(workflows, project);
  if (studios.length === 0) {
    const own = taskWorkflow(workflows, project, { workflow_id: null });
    const one = issues.every((issue) => taskWorkflow(workflows, project, issue) === own);
    return [{ key: "", workflow: one ? own : null, studio: false }];
  }
  const columns: TrackColumn[] = studios.map((s) => ({ ...s, studio: true }));
  const ids = new Set(studios.map((s) => s.workflow.id));
  if (issues.some((issue) => !ids.has(taskWorkflow(workflows, project, issue)?.id ?? ""))) {
    columns.push({ key: "", workflow: null, studio: false });
  }
  return columns;
}

/** The steps a task can be on inside a column, in order. */
export const pathSteps = (workflow: FactoryWorkflow | null): FactoryStep[] =>
  (workflow?.steps ?? []).filter((s) => !ASIDE.includes(s.status_key));

export interface TrackPlace {
  column: number;
  workflow: FactoryWorkflow | null;
  /** Index among the path's steps; -1 on a status that stands beside it. */
  position: number;
}

export function trackPlace(
  columns: readonly TrackColumn[],
  workflow: FactoryWorkflow | null,
  status: string,
): TrackPlace {
  const studio = columns.findIndex((c) => c.studio && c.workflow?.id === workflow?.id);
  const column = studio >= 0 ? studio : Math.max(0, columns.findIndex((c) => !c.studio));
  return { column, workflow, position: pathSteps(workflow).findIndex((s) => s.status_key === status) };
}

/** The most advanced first: by studio, then by step, then the oldest number. */
export function byAdvance(columns: readonly TrackColumn[]) {
  const rank = (place: TrackPlace) => (columns[place.column]?.studio || columns.length === 1 ? place.column : -1);
  return (a: { place: TrackPlace; number: number }, b: { place: TrackPlace; number: number }): number =>
    rank(b.place) - rank(a.place) || b.place.position - a.place.position || a.number - b.number;
}

export type MarkState = TaskStepState | "unknown";

export interface Mark {
  key: string;
  state: MarkState;
}

/** The marks of the column a task is in. */
export function hereMarks(workflow: FactoryWorkflow | null, input: Omit<TaskStepsInput, "steps" | "lanes" | "defaultLaneKey">): Mark[] {
  if (!workflow) return [];
  const steps = taskSteps({ ...input, steps: workflow.steps, lanes: workflow.lanes, defaultLaneKey: workflow.default_lane_key });
  const marks = steps.map(({ key, state }): Mark => ({ key, state }));
  // A status beside the path says nothing of how far the task got: it comes first.
  const aside = steps.findIndex((s) => s.current && ASIDE.includes(s.key));
  return aside > 0 ? [marks[aside]!, ...marks.filter((_, i) => i !== aside)] : marks;
}

/**
 * The marks of a studio the task is not in. `from` is the linked task that went
 * through it. Without one, a passed studio stays unknown: nothing says the task
 * was ever there.
 */
export function otherMarks(
  workflow: FactoryWorkflow | null,
  where: "before" | "after",
  laneKey: string | null | undefined,
  from: (Pick<Issue, "status" | "lane_key"> & { done: boolean }) | null,
): Mark[] {
  const steps = pathSteps(workflow);
  const lanes = workflow?.lanes ?? [];
  const source = where === "before" ? from : null;
  // A lane of another workflow says nothing here.
  const named = source ? source.lane_key : where === "after" ? laneKey : null;
  const lane = lanes.find((l) => l.key === named)?.key ?? null;
  const at = source ? steps.findIndex((s) => s.status_key === source.status) : -1;
  return steps.map((step, i): Mark => {
    const key = step.status_key;
    if (where === "before" && !source) return { key, state: "unknown" };
    if (lane && !takes(step, lane, lanes)) return { key, state: "skipped" };
    const passed = !!source && (source.done || i < at);
    return { key, state: passed ? "passed" : "upcoming" };
  });
}

/** The task a task was made from: the one it was continued from, else its parent. */
export const linkedFrom = (issue: Pick<Issue, "id" | "parent_issue_id">, sources: ReadonlyMap<string, string>): string | null =>
  sources.get(issue.id) ?? issue.parent_issue_id ?? null;

/** For each earlier column, the nearest linked task that was in it. */
export function lineageByColumn(
  issue: Issue,
  column: number,
  byId: ReadonlyMap<string, Issue>,
  sources: ReadonlyMap<string, string>,
  columnOf: (task: Issue) => number,
): Map<number, Issue> {
  const found = new Map<number, Issue>();
  const seen = new Set([issue.id]);
  for (let next = linkedFrom(issue, sources); next && !seen.has(next); ) {
    seen.add(next);
    const task = byId.get(next);
    if (!task) break;
    const at = columnOf(task);
    if (at >= 0 && at < column && !found.has(at)) found.set(at, task);
    next = linkedFrom(task, sources);
  }
  return found;
}
