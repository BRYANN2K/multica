"use client";

/**
 * What fills the centre of a studio for the task in hand: the view its step
 * asks for, or the task sheet. The frame mounts `TaskCentre`.
 */

import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { isDossier } from "@multica/core/dossier";
import { stepView, type StepView } from "@multica/core/factory/step-view";
import { issuePullRequestsOptions } from "@multica/core/github";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows";
import { projectListOptions } from "@multica/core/projects/queries";
import { issueDetailOptions } from "@multica/core/issues/queries";
import { memberListOptions } from "@multica/core/workspace/queries";
import { useIsGuest } from "@multica/core/permissions";
import type { Issue } from "@multica/core/types";
import { Lock } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { cn } from "@multica/ui/lib/utils";
import { ReceivedContested } from "../../delivery/task-links";
import { useT } from "../../i18n";
import { useTaskWorkflow } from "../../issues/components/task-flow";
import { useStatusLabel } from "../../issues/utils/status-label";
import { AfterTheFact, ViewEmpty, ViewFailed, ViewLoading } from "./shell";
import { TaskSheet } from "./sheet/task-sheet";
import { TASK_VIEWS } from "./views";

export interface TaskCentreProps {
  issueId: string;
  /** The passed step the step bar looks at; null for the one the task is on. */
  lookedAt: string | null;
  onLook: (stepKey: string | null) => void;
  /** Whether the task sheet is shown instead of the step's view. */
  sheet: boolean;
  onSheetChange: (open: boolean) => void;
  /** Brings the task's chat forward. Without it, comments open on the task page. */
  onOpenChat?: () => void;
  /** The buttons that settle the task are shown above this, not in the view. */
  actionsElsewhere?: boolean;
  /** Whether the view has the whole window, where the host can give it. */
  fullFrame?: boolean;
  onFullFrameChange?: (fullFrame: boolean) => void;
  className?: string;
}

/** Where typing, or an open menu or dialog, keeps its own keys. */
const OWN_KEYS = 'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]';

/** ⌘ I (Ctrl+I) opens or closes the sheet; Escape leaves it, then a step looked at. */
function useCentreKeys({ lookedAt, onLook, sheet, onSheetChange }: TaskCentreProps) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || (event.target as Element | null)?.closest?.(OWN_KEYS)) return;
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "i") {
        event.preventDefault();
        onSheetChange(!sheet);
      } else if (event.key === "Escape" && sheet) {
        event.preventDefault();
        onSheetChange(false);
      } else if (event.key === "Escape" && lookedAt !== null) {
        event.preventDefault();
        onLook(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lookedAt, onLook, sheet, onSheetChange]);
}

export function TaskCentre(props: TaskCentreProps) {
  const { issueId, sheet, className } = props;
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const guest = useIsGuest(wsId);
  // A guest reads as a member until the list of members answers: wait for it.
  const members = useQuery(memberListOptions(wsId));
  const query = useQuery(issueDetailOptions(wsId, issueId));
  useCentreKeys(props);
  const issue = query.data;

  return (
    <div data-slot="task-centre" tabIndex={-1} className={cn("flex h-full min-h-0 min-w-0 flex-col outline-none", className)}>
      {!issue || members.isPending ? (
        query.isPending || members.isPending ? (
          <ViewLoading />
        ) : (
          <ViewFailed title={t(($) => $.view.task_missing)} onRetry={() => void query.refetch()} />
        )
      ) : sheet ? (
        <TaskSheet key={issue.id} issue={issue} guest={guest} onOpenChat={props.onOpenChat} actionsElsewhere={props.actionsElsewhere} />
      ) : (
        <StepCentre key={issue.id} {...props} issue={issue} guest={guest} />
      )}
    </div>
  );
}

/** The kind of view the step of a task opens with, and whether it is known yet. */
export function useStepViewKind(issue: Issue, guest: boolean, lookedAt: string | null = null) {
  const wsId = useWorkspaceId();
  const workflows = useQuery(issueWorkflowListOptions(wsId));
  // The project says which workflow the task follows: without it there is
  // no telling what its step is set to.
  const projects = useQuery({ ...projectListOptions(wsId), enabled: !!issue.project_id });
  const workflow = useTaskWorkflow(issue);
  const unknown = workflows.isPending || (!!issue.project_id && projects.isPending);
  const stepKey = lookedAt ?? issue.status;
  const past = stepKey !== issue.status;
  const setting = workflow?.steps.find((s) => s.status_key === stepKey)?.view;
  // Read only when a step without a setting asks the task's data.
  const ask = !setting && !past && !guest && !unknown;
  const pulls = useQuery({ ...issuePullRequestsOptions(issue.id), enabled: ask });

  // `ask` again: a query that is off still hands back what another read cached.
  const openPull = ask && !!pulls.data?.pull_requests.some((pr) => pr.state === "open");
  return {
    kind: stepView(setting, { openPull, past, dossier: isDossier(issue.description) }),
    stepKey,
    past,
    loading: unknown || (ask && pulls.isPending),
    failed: (workflows.isError && !workflows.data) || (projects.isError && !projects.data),
    retry: () => {
      void workflows.refetch();
      void projects.refetch();
    },
  };
}

/** The kind of view `TaskCentre` shows for this task, or null while it is not known. */
export function useCentreKind(issue: Issue, lookedAt: string | null): StepView | null {
  const guest = useIsGuest(useWorkspaceId());
  const { kind, loading, failed } = useStepViewKind(issue, guest, lookedAt);
  return loading || failed ? null : kind;
}

function StepCentre({ issue, guest, lookedAt, onLook, onSheetChange, onOpenChat, actionsElsewhere, fullFrame, onFullFrameChange }: TaskCentreProps & { issue: Issue; guest: boolean }) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const stepName = useStatusLabel(wsId);
  const { kind, stepKey, past, loading, failed, retry } = useStepViewKind(issue, guest, lookedAt);

  if (loading) return <ViewLoading />;
  if (failed) return <ViewFailed onRetry={retry} />;
  const { View, guests } = TASK_VIEWS[kind];
  const openSheet = () => onSheetChange(true);
  return (
    <div data-view={kind} className="flex min-h-0 flex-1 flex-col">
      {past && <AfterTheFact looked={stepName(stepKey)} current={stepName(issue.status)} onBack={() => onLook(null)} />}
      {/* A dossier says it in its own sections, as it stands now. */}
      {!past && !guest && kind !== "dossier" && <ReceivedContested issue={issue} />}
      {guest && !guests ? (
        <ViewEmpty
          icon={Lock}
          title={t(($) => $.view.guest)}
          action={
            <Button variant="outline" size="xs" onClick={openSheet}>
              {t(($) => $.view.open_sheet)}
            </Button>
          }
        />
      ) : (
        <View
          key={`${kind}:${stepKey}`}
          issue={issue}
          stepName={stepName(stepKey)}
          stepKey={stepKey}
          readOnly={past || guest}
          actionsElsewhere={actionsElsewhere}
          guest={guest}
          onOpenSheet={openSheet}
          besideChat={!!onOpenChat}
          fullFrame={fullFrame}
          onFullFrameChange={onFullFrameChange}
        />
      )}
    </div>
  );
}
