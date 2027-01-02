"use client";

/**
 * The merge of a task's pull request, with the review queue's own button, rule
 * and permissions. Where it cannot be done from here, it says so and leads to
 * the pull request.
 */
import { useMemo, type ReactNode } from "react";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueWorkflows } from "@multica/core/issue-workflows";
import type { GitHubPullRequest, Issue } from "@multica/core/types";
import { buttonVariants } from "@multica/ui/components/ui/button";
import { ExternalLink, GitMerge } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../i18n";
import { usePlanHost } from "../projects/components/plan/plan-host";
import { usePlan } from "../projects/components/plan/use-plan";
import { MergeButton, useMergeLabel } from "./merge-button";
import { useTrainMerge } from "./use-train-merge";

function Outside({ pull, said, className }: { pull: GitHubPullRequest; said: string; className?: string }) {
  const { t } = useT("window");
  return (
    <>
      <p className={cn("min-w-0 flex-1 text-caption text-muted-foreground", className)}>{said}</p>
      <a className={buttonVariants({ variant: "outline", size: "sm" })} href={pull.html_url} target="_blank" rel="noreferrer noopener">
        {t(($) => $.task.open_pull)}
        <ExternalLink />
      </a>
    </>
  );
}

interface Props {
  issue: Issue;
  pull: GitHubPullRequest;
  /** In a header there is room for the button only: the reason is read on it. */
  compact?: boolean;
  /** What the merge does, where it is more than a merge. */
  label?: string;
  icon?: ReactNode;
}

function Train({ issue, pull, compact, label: says, icon }: Props) {
  const { t } = useT("window");
  const wsId = useWorkspaceId();
  const base = usePlan(wsId);
  const { workflows } = useIssueWorkflows(wsId);
  // A task in a studio follows the studio's own steps, not its project's: they say where it is reviewed.
  // The plan's list of tasks does not carry that workflow; the task read whole does.
  const own = workflows.find((workflow) => workflow.id === issue.workflow_id);
  const plan = useMemo(
    () => (own ? { ...base, workflowOf: (one: Issue) => (one.id === issue.id ? own : base.workflowOf(one)) } : base),
    [base, own, issue.id],
  );
  const { train } = usePlanHost();
  const merge = useTrainMerge({
    plan,
    train,
    repo: `${pull.repo_owner}/${pull.repo_name}`,
    number: pull.number,
    projectId: issue.project_id,
    onMerged: () => {},
  });
  const into = useMergeLabel(merge);
  const label = says ?? into;
  if (!merge.offered) {
    return (
      <Outside
        pull={pull}
        className={compact ? "sr-only" : undefined}
        said={plan.loading ? t(($) => $.task.merge_checking) : t(($) => $.task.merge_blocked_here)}
      />
    );
  }
  // Why it cannot be merged is never cut: whole where there is room or something failed, else on the button.
  const aside = compact && !merge.failed;
  return (
    <>
      {merge.note && (
        <span className={cn("text-caption text-muted-foreground", aside ? "sr-only" : compact ? "shrink-0" : "order-last min-w-0 basis-full")}>{merge.note}</span>
      )}
      <MergeButton merge={merge} label={label} icon={icon ?? <GitMerge />} compact={compact} />
    </>
  );
}

export function TaskMerge(props: Props) {
  const { t } = useT("window");
  const { train } = usePlanHost();
  // Only the desktop app can run the merge, and only on GitHub.
  if (!train || (props.pull.provider ?? "github") !== "github") {
    return (
      <Outside pull={props.pull} className={props.compact ? "sr-only" : undefined} said={t(($) => $.task.merge_blocked_here)} />
    );
  }
  return <Train {...props} />;
}
