"use client";

import type { CSSProperties } from "react";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { paletteColor } from "@multica/core/appearance";
import { issueLinksOptions } from "@multica/core/delivery/queries";
import { factoryKeys, projectPipelineOptions } from "@multica/core/factory/queries";
import { useWorkspaceId } from "@multica/core/hooks";
import { defaultWorkflow, issueWorkflowListOptions } from "@multica/core/issue-workflows";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { issueDetailOptions } from "@multica/core/issues/queries";
import { projectListOptions } from "@multica/core/projects/queries";
import type { Issue, IssueStatusCategory } from "@multica/core/types";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../i18n";
import { arrowTarget } from "./scroll";
import { StepMark } from "./step-mark";

export interface TrailTask {
  id: string;
  identifier: string;
  title: string;
}

export interface TrailStudio {
  /** The pipeline step that names it. */
  key: string;
  workflowId: string;
  name: string;
  category: IssueStatusCategory;
  icon: string | null;
  color?: string;
  state: "passed" | "current" | "upcoming";
  /** The task this one came from in a passed studio, when the data has it. */
  from: TrailTask | null;
  /** The task made from this one in a later studio. */
  to?: TrailTask | null;
}

export interface TrailViewProps {
  studios: readonly TrailStudio[];
  /** A studio was picked: one passed, whose `from` says whether a task is linked, or a later one with its `to`. */
  onOpen: (studio: TrailStudio) => void;
  className?: string;
}

/** The project's studios beside a task's title: passed, current, to come. */
export function TrailView({ studios, onOpen, className }: TrailViewProps) {
  const { t } = useT("factory");
  const current = Math.max(0, studios.findIndex((s) => s.state === "current"));
  return (
    <div
      role="toolbar"
      aria-label={t(($) => $.trail.label)}
      data-slot="task-trail"
      className={cn("flex shrink-0 items-center gap-0.75", className)}
      onKeyDown={(event) => {
        const buttons = [...event.currentTarget.querySelectorAll("button")];
        const next = arrowTarget(event, buttons.indexOf(event.target as HTMLButtonElement), buttons.length);
        if (next === null) return;
        event.preventDefault();
        buttons[next]?.focus();
      }}
    >
      {studios.map((studio, index) => {
        const name =
          studio.state === "passed"
            ? studio.from
              ? t(($) => $.trail.from, { studio: studio.name, id: studio.from!.identifier, title: studio.from!.title })
              : t(($) => $.trail.passed, { studio: studio.name })
            : studio.to
              ? t(($) => $.trail.from, { studio: studio.name, id: studio.to.identifier, title: studio.to.title })
              : t(($) => $.trail[studio.state as "current" | "upcoming"], { studio: studio.name });
        const opens = studio.state === "passed" || !!studio.to;
        return (
          <button
            key={studio.key}
            type="button"
            aria-label={name}
            title={name}
            aria-current={studio.state === "current" ? "step" : undefined}
            aria-disabled={opens ? undefined : true}
            data-state={studio.state}
            tabIndex={index === current ? 0 : -1}
            onClick={() => opens && onOpen(studio)}
            style={{ "--studio-color": studio.color ?? "var(--brand)" } as CSSProperties}
            className={cn(
              "flex size-5 shrink-0 items-center justify-center rounded-md",
              "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
              opens && "cursor-pointer text-(--studio-color) hover:bg-accent",
              studio.state === "current" && "cursor-default bg-(--studio-color)/20 text-(--studio-color)",
              studio.state === "upcoming" && !opens && "cursor-default text-faint-foreground opacity-60",
            )}
          >
            <StepMark statusKey={studio.key} category={studio.category} icon={studio.icon} className="size-3" />
          </button>
        );
      })}
    </div>
  );
}

export interface TrailProps {
  issueId: string;
  onOpen: (studio: TrailStudio) => void;
  className?: string;
}

/** The task a task was made from: the comment it was continued from, else its parent. */
const madeFrom = (issue: Issue) =>
  issue.source_context?.current_source?.issue_id ??
  issue.source_context?.snapshot.source_issue.id ??
  issue.parent_issue_id;

/** The tasks a task came from, the nearest first, at most `depth` of them. */
async function lineage(client: QueryClient, wsId: string, issue: Issue, depth: number) {
  const seen = new Set([issue.id]);
  const chain: Issue[] = [];
  for (let next = madeFrom(issue); next && !seen.has(next) && chain.length < depth; ) {
    seen.add(next);
    // One that is gone, or that the viewer may not read, ends the line.
    const found: Issue | null = await client.ensureQueryData(issueDetailOptions(wsId, next)).catch(() => null);
    if (!found) break;
    chain.push(found);
    next = madeFrom(found);
  }
  return chain;
}

/** The studios of the project's pipeline for one task; nothing outside a pipeline. */
export function useTrail(issueId: string): TrailStudio[] | null {
  const wsId = useWorkspaceId();
  const catalog = useIssueStatuses(wsId);
  const { data: issue } = useQuery(issueDetailOptions(wsId, issueId));
  const workflows = useQuery(issueWorkflowListOptions(wsId)).data;
  const projects = useQuery(projectListOptions(wsId)).data;
  const pipeline = useQuery({ ...projectPipelineOptions(wsId, issue?.project_id ?? ""), enabled: !!issue?.project_id }).data;
  const studios = pipeline?.studios ?? [];

  const workflowOf = (task: Pick<Issue, "workflow_id" | "project_id">) =>
    task.workflow_id ?? projects?.find((p) => p.id === task.project_id)?.workflow_id ?? defaultWorkflow(workflows)?.id;
  const at = issue && projects && workflows ? studios.findIndex((s) => s.workflow_id === workflowOf(issue)) : -1;

  const { data: links, isPending, failureCount } = useQuery(issueLinksOptions(wsId, issueId));
  // A read that failed once is tried again meanwhile: the line does not wait for it.
  const linking = isPending && failureCount === 0;
  // Real links say where a task came from; without any, its parent or the comment it continues does.
  const before = links?.path.filter((task) => task.relation === "before") ?? [];
  const after = links?.path.filter((task) => task.relation === "after") ?? [];
  const chain = useQuery({
    queryKey: [...factoryKeys.taskLists(wsId), "lineage", issueId],
    queryFn: ({ client }) => lineage(client, wsId, issue!, studios.length),
    enabled: !!issue && at > 0 && !linking && before.length === 0,
    staleTime: 30_000,
  }).data;

  if (at < 0) return null;
  return studios.map((studio, i) => {
    const here = (task: Pick<Issue, "workflow_id" | "project_id">) => workflowOf(task) === studio.workflow_id;
    // The nearest one: a task may have been through a studio twice.
    const from = i < at ? (before.findLast(here) ?? chain?.find(here)) : undefined;
    const to = i > at ? after.find(here) : undefined;
    return {
      key: studio.step_key,
      workflowId: studio.workflow_id,
      name: studio.name,
      category: catalog.categoryOf(studio.step_key),
      icon: studio.icon || null,
      color: paletteColor(studio.color) || undefined,
      state: i < at ? "passed" : i === at ? "current" : "upcoming",
      from: from ? { id: from.id, identifier: from.identifier, title: from.title } : null,
      to: to ? { id: to.id, identifier: to.identifier, title: to.title } : null,
    };
  });
}

export function Trail({ issueId, ...props }: TrailProps) {
  const studios = useTrail(issueId);
  return studios ? <TrailView studios={studios} {...props} /> : null;
}
