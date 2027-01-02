"use client";

/** The tasks a version takes, each with what its own data says is not settled. */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { taskLabelsOptions } from "@multica/core/delivery/queries";
import type { LinkIssue } from "@multica/core/delivery/types";
import { issueCardFactsOptions, type IssueCardFacts } from "@multica/core/factory/card-facts";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import type { FactoryWorkflow } from "@multica/core/types";
import { Badge } from "@multica/ui/components/ui/badge";
import { Button } from "@multica/ui/components/ui/button";
import { Check, Circle, TriangleAlert } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../i18n";
import { stepName as nameOf } from "@multica/core/factory/step-name";
import { useStatusLabel } from "../../issues/utils/status-label";
import { LabelChip } from "../../labels/label-chip";
import { AppLink } from "../../navigation";

export type Risk =
  | { kind: "criteria"; count: number }
  | { kind: "checks_failed" | "checks_running" | "question" | "held" };

export function risksOf(fact: IssueCardFacts | undefined): Risk[] {
  if (!fact) return [];
  const risks: Risk[] = [];
  const open = fact.verdicts ? fact.verdicts.total - fact.verdicts.pass : 0;
  if (open > 0) risks.push({ kind: "criteria", count: open });
  if (fact.pull_requests?.checks_failed) risks.push({ kind: "checks_failed" });
  else if (fact.pull_requests?.checks_running) risks.push({ kind: "checks_running" });
  if (fact.question) risks.push({ kind: "question" });
  if (fact.hold) risks.push({ kind: "held" });
  return risks;
}

/** One read for all the tasks, however many there are. Undefined until it is known. */
export function useTaskFacts(tasks: readonly LinkIssue[]) {
  const wsId = useWorkspaceId();
  const { data } = useQuery(issueCardFactsOptions(wsId, tasks.map((task) => task.id)));
  return data?.supported ? data.byId : undefined;
}

export function TaskRiskList({
  tasks,
  onOpen,
  className,
  first,
}: {
  tasks: readonly LinkIssue[];
  onOpen?: () => void;
  className?: string;
  /** How many to show before the rest is asked for. */
  first?: number;
}) {
  const { t } = useT("delivery");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const stepName = useStatusLabel(wsId);
  const facts = useTaskFacts(tasks);
  // What a workspace calls a migration or a setting is its own label.
  const labels = useQuery(taskLabelsOptions(wsId, tasks.map((task) => task.id))).data;
  const workflows = useQuery(issueWorkflowListOptions(wsId)).data as FactoryWorkflow[] | undefined;
  const [all, setAll] = useState(false);
  const said = (risk: Risk) =>
    risk.kind === "criteria" ? t(($) => $.risk.criteria, { count: risk.count }) : t(($) => $.risk[risk.kind]);
  const cut = first !== undefined && !all && tasks.length > first;
  const shown = cut ? tasks.slice(0, first) : tasks;

  return (
    <>
      <ul aria-label={t(($) => $.version.tasks)} className={cn("flex flex-col gap-1.5", className)}>
        {shown.map((task) => {
          const fact = facts?.get(task.id);
          const risks = risksOf(fact);
          const lane = workflows?.find((w) => w.id === task.workflow_id)?.lanes?.find((l) => l.key === fact?.lane_key)?.name;
          const Mark = risks.length > 0 ? TriangleAlert : fact ? Check : Circle;
          return (
            <li key={task.id} className="flex min-w-0 items-start gap-2 text-label">
              <Mark aria-hidden className={cn("mt-0.75 size-3.5 shrink-0", risks.length > 0 ? "text-warning" : "text-muted-foreground")} />
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-2">
                  <AppLink href={paths.issueDetail(issueRouteRef(task))} onClick={onOpen} title={task.title} className="min-w-0 truncate hover:underline">
                    <span className="mr-1.5 text-muted-foreground tabular-nums">{task.identifier}</span>
                    <bdi>{task.title}</bdi>
                  </AppLink>
                  {lane && <Badge variant="neutral">{lane}</Badge>}
                  {labels?.get(task.id)?.map((label) => <LabelChip key={label.id} label={label} className="shrink-0" />)}
                  <span className="ml-auto shrink-0 text-caption text-muted-foreground">{nameOf(workflows?.find((w) => w.id === task.workflow_id), task.status, stepName(task.status))}</span>
                </div>
                {risks.length > 0 && <p className="text-caption text-warning">{risks.map(said).join(" · ")}</p>}
              </div>
            </li>
          );
        })}
      </ul>
      {cut && (
        <Button size="xs" variant="ghost" className="self-start" onClick={() => setAll(true)}>
          {t(($) => $.version.show_all, { count: tasks.length })}
        </Button>
      )}
    </>
  );
}
