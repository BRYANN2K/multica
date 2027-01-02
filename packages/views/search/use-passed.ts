"use client";

import { useMemo } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { foldPassed } from "@multica/core/delivery/passed";
import { passedIssuesOptions } from "@multica/core/delivery/queries";
import { stepName } from "@multica/core/factory/step-name";
import { pipelineStudios } from "@multica/core/factory/tracks";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows/queries";
import { projectListOptions } from "@multica/core/projects/queries";
import { parseSearchQueryNumber } from "@multica/core/search/cancelled-rank";
import type { FactoryWorkflow, SearchIssueResult } from "@multica/core/types";
import type { PassedIssue } from "@multica/core/types/handoff";
import { useStatusLabel } from "../issues/utils/status-label";

/** A task and the studio it stands in, as the project names it. */
export interface PassedPlace {
  id: string;
  identifier: string;
  title: string;
  studio: string;
}

export interface PassedLine {
  /** Of the task shown. */
  studio: string;
  others: PassedPlace[];
}

/** The tasks found, each piece of work once: at the studio it is in now. */
export function usePassed(found: SearchIssueResult[], query: string): { issues: SearchIssueResult[]; lines: ReadonlyMap<string, PassedLine> } {
  const wsId = useWorkspaceId();
  const some = found.length > 0;
  const { data: projects } = useQuery({ ...projectListOptions(wsId), enabled: some });
  // Work is passed between the studios of a pipeline: without one there is nothing to ask.
  const piped = useMemo(() => {
    const ids = new Set(projects?.filter((project) => project.pipeline_workflow_id).map((project) => project.id));
    return found.filter((issue) => issue.project_id && ids.has(issue.project_id)).map((issue) => issue.id);
  }, [found, projects]);
  const { data: known } = useQuery({ ...passedIssuesOptions(wsId, piped), placeholderData: keepPreviousData });
  const { data: workflows } = useQuery({ ...issueWorkflowListOptions(wsId), enabled: piped.length > 0 });
  const { categoryOf } = useIssueStatuses(wsId);
  const label = useStatusLabel(wsId);

  return useMemo(() => {
    if (piped.length === 0 || !known?.length) return { issues: found, lines: new Map() };
    const number = parseSearchQueryNumber(query);
    const folded = foldPassed(found, known, (issue) => categoryOf(issue.status) === "closed", (issue) => issue.number === number);
    const all = workflows as FactoryWorkflow[] | undefined;
    const studioOf = (issue: PassedIssue): string => {
      const project = projects?.find((one) => one.id === issue.project_id);
      const studio = pipelineStudios(all, project).find((one) => one.workflow.id === issue.workflow_id);
      const pipeline = all?.find((one) => one.id === project?.pipeline_workflow_id);
      return studio ? stepName(pipeline, studio.key, label(studio.key)) : (all?.find((one) => one.id === issue.workflow_id)?.name ?? "");
    };
    const lines = new Map<string, PassedLine>();
    for (const [id, others] of folded.others) {
      lines.set(id, {
        studio: studioOf(folded.passed.get(id)!),
        others: others.map((issue) => ({ id: issue.id, identifier: issue.identifier, title: issue.title, studio: studioOf(issue) })),
      });
    }
    return { issues: folded.issues, lines };
  }, [found, piped, known, query, workflows, projects, categoryOf, label]);
}
