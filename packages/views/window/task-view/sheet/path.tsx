"use client";

/**
 * Where a task stands in the project's studios, with the task linked to it in
 * each: the one it came from before, the one made from it after. Then every
 * link, with what left with it.
 */

import type { CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import type { FactoryWorkflow, Issue } from "@multica/core/types";
import { cn } from "@multica/ui/lib/utils";
import { AskBackButton, PassTaskButton } from "../../../delivery/pass-buttons";
import { TaskLinks } from "../../../delivery/task-links";
import { useT } from "../../../i18n";
import { useTaskStepBar } from "../../task-frame/step-bar";
import { StepMark } from "../../task-frame/step-mark";
import { useTrail, type TrailStudio } from "../../task-frame/trail";
import { AppLink } from "../../../navigation";
import { SheetSection } from "./section";

const ASIDE = ["backlog", "blocked", "cancelled"];

export function StudioPath({ issue, guest, actionsElsewhere = false }: { issue: Issue; guest: boolean; actionsElsewhere?: boolean }) {
  const { t } = useT("factory");
  // The header and the chat settle the task; at any other time its menu still passes it on.
  const doors = actionsElsewhere ? null : (
    <>
      <AskBackButton issue={issue} size="xs" variant="ghost" />
      <PassTaskButton issue={issue} size="xs" variant="ghost" />
    </>
  );
  const studios = useTrail(issue.id);
  if (!studios) {
    // Still reading, or the task is in no pipeline.
    return (
      <SheetSection title={t(($) => $.task_sheet.path)} actions={doors}>
        <p className="text-label text-muted-foreground">{t(($) => $.task_sheet.path_none)}</p>
        {!guest && <TaskLinks issue={issue} />}
      </SheetSection>
    );
  }
  return (
    <SheetSection title={t(($) => $.task_sheet.path)} actions={doors}>
      <ol className="grid grid-cols-2 gap-2 @3xl/sheet:grid-cols-4">
        {studios.map((studio) => (
          <Studio key={studio.key} issue={issue} studio={studio} />
        ))}
      </ol>
      {!guest && <TaskLinks issue={issue} />}
    </SheetSection>
  );
}

function Studio({ issue, studio }: { issue: Issue; studio: TrailStudio }) {
  const { t } = useT("factory");
  const { t: delivery } = useT("delivery");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const workflows = useQuery(issueWorkflowListOptions(wsId)).data as FactoryWorkflow[] | undefined;
  const count = (workflows?.find((w) => w.id === studio.workflowId)?.steps ?? []).filter((s) => !ASIDE.includes(s.status_key)).length;
  const head = (
    <p className="flex min-w-0 items-center gap-1.5 text-label font-semibold">
      <StepMark statusKey={studio.key} category={studio.category} icon={studio.icon} className="size-3.5 shrink-0 text-(--studio)" />
      <span className="truncate">{studio.name}</span>
    </p>
  );
  return (
    <li
      aria-current={studio.state === "current" ? "step" : undefined}
      style={{ "--studio": studio.color ?? "var(--brand)" } as CSSProperties}
      className={cn("flex min-w-0 flex-col gap-1.5 rounded-card border bg-card p-3", studio.state === "upcoming" && !studio.to && "opacity-50")}
    >
      {head}
      {studio.state === "current" ? (
        <Here issue={issue} />
      ) : (
        <>
          <p className="truncate text-caption text-muted-foreground">
            {studio.to ? (
              <AppLink href={paths.issueDetail(issueRouteRef(studio.to))} title={studio.to.title} className="hover:underline">
                {delivery(($) => $.links.to, { id: studio.to.identifier })}
              </AppLink>
            ) : studio.state === "upcoming" ? (
              t(($) => $.task_sheet.path_not_yet)
            ) : studio.from ? (
              <AppLink href={paths.issueDetail(issueRouteRef(studio.from))} title={studio.from.title} className="hover:underline">
                {t(($) => $.task_sheet.path_from, { id: studio.from.identifier })}
              </AppLink>
            ) : (
              t(($) => $.task_sheet.path_no_link)
            )}
          </p>
          <Segments done={studio.state === "passed" && studio.from ? count : 0} total={count} />
        </>
      )}
    </li>
  );
}

/** The step the task is on, and how far along its studio that is. */
function Here({ issue }: { issue: Issue }) {
  const { steps } = useTaskStepBar(issue);
  const at = steps?.findIndex((step) => step.current) ?? -1;
  return (
    <>
      <p className="truncate text-caption text-muted-foreground">{steps?.[at]?.name ?? ""}</p>
      <Segments done={Math.max(at, 0)} current={at >= 0} total={steps?.length ?? 0} />
    </>
  );
}

function Segments({ done, current, total }: { done: number; current?: boolean; total: number }) {
  return (
    <span aria-hidden className="flex gap-0.5">
      {Array.from({ length: total }, (_, i) => (
        <i key={i} className={cn("h-0.75 flex-1 rounded-full", i < done ? "bg-(--studio)" : current && i === done ? "bg-foreground" : "bg-muted")} />
      ))}
    </span>
  );
}
