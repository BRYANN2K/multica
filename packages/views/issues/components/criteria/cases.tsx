"use client";

/** What a run tried beyond the criteria and what bothered it, as the server keeps them. */

import { useQuery } from "@tanstack/react-query";
import { agentTaskSnapshotOptions } from "@multica/core/agents/queries";
import { issueVerdictsOptions } from "@multica/core/factory/queries";
import type { Issue, IssueCase, IssueVerdict } from "@multica/core/types";

type Written = Pick<IssueVerdict, "author_type" | "author_id">;

const NO_CASES: IssueCase[] = [];

/**
 * Whether the agent that said it is trying something is still at work on the
 * task. A run that ended without saying the result is not trying anything.
 */
export function useStillAtWork(issue: { id?: string; workspace_id?: string }, asked: boolean): (line: Written) => boolean {
  const wsId = issue.workspace_id ?? "";
  const { data } = useQuery({ ...agentTaskSnapshotOptions(wsId), enabled: asked && !!wsId });
  return (line) =>
    asked && line.author_type === "agent" && (data ?? []).some((run) => run.issue_id === issue.id && run.agent_id === line.author_id && run.status === "running");
}

export type CaseState = "broke" | "passed" | "running" | "todo";

export interface ShownCase extends IssueCase {
  state: CaseState;
}

export interface IssueCases {
  cases: ShownCase[];
  annoyances: IssueCase[];
}

/** Those recorded on one step, or on any when none is named. */
export function useIssueCases(issue: Issue, stepKey?: string): IssueCases {
  const wsId = issue.workspace_id ?? "";
  const { data } = useQuery(issueVerdictsOptions(wsId, wsId ? issue.id : ""));
  const all = data?.cases ?? NO_CASES;
  const atWork = useStillAtWork(issue, all.some((c) => c.result === "running"));
  const here = all.filter((c) => !stepKey || c.status_key === stepKey).toSorted((a, b) => a.position - b.position);
  const stateOf = (c: IssueCase): CaseState =>
    c.result === "fail" ? "broke" : c.result === "pass" ? "passed" : c.result === "running" && atWork(c) ? "running" : "todo";
  return {
    cases: here.filter((c) => c.kind === "case").map((c) => ({ ...c, state: stateOf(c) })),
    annoyances: here.filter((c) => c.kind === "annoyance"),
  };
}

export const isPlayed = (found: ShownCase) => found.state === "broke" || found.state === "passed";
