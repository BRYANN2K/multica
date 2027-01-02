"use client";

/**
 * The task sheet: title, external tickets, request, path through the studios,
 * criteria, sub-tasks, deliverables and activity, with properties, links, runs
 * and actions beside. Comments are read and written in the chat.
 */

import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useColumnFold } from "@multica/core/panel";
import { useWorkspaceId } from "@multica/core/hooks";
import { useGitHubSettings, issuePullRequestsOptions } from "@multica/core/github";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { issueDetailOptions, issueEnvironmentsOptions, issueTimelineOptions } from "@multica/core/issues/queries";
import { useUpdateIssue } from "@multica/core/issues/mutations";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import type { Issue } from "@multica/core/types";
import { GitPullRequest, Server } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { toast } from "sonner";
import { ReactionBar } from "@multica/ui/components/common/reaction-bar";
import { useAuthStore } from "@multica/core/auth";
import { useActorName } from "@multica/core/workspace/hooks";
import { useT } from "../../../i18n";
import { CriteriaSection } from "../../../issues/components/criteria/criteria-section";
import { IssueDuplicateBanner } from "../../../issues/components/issue-duplicates";
import { IssueEnvironmentsSection } from "../../../issues/components/issue-environments-section";
import { IssueStandbyBanner } from "../../../issues/components/issue-standby-banner";
import { IssueTitle } from "../../../issues/components/issue-title";
import { PullRequestsSection } from "../../../issues/components/pull-requests-section";
import { SourceContextBadge } from "../../../issues/components/source-context-viewer";
import { HoldNotice } from "../../../issues/components/task-flow";
import { useIssueReactions } from "../../../issues/hooks/use-issue-reactions";
import { useNavigation } from "../../../navigation";
import { useIssueCode } from "../../../platform";
import { Activity } from "./activity";
import { DeliverableFiles, useDeliverables } from "./deliverables";
import { TaskDescription } from "./description";
import { StudioPath } from "./path";
import { SheetSection } from "./section";
import { SheetSide } from "./side";
import { SubTasks } from "./sub-tasks";

export function TaskSheet({
  issue,
  guest,
  onOpenChat,
  actionsElsewhere = false,
}: {
  issue: Issue;
  guest: boolean;
  onOpenChat?: () => void;
  /** The buttons that settle the task are shown above this, not in it. */
  actionsElsewhere?: boolean;
}) {
  const { t } = useT("factory");
  const { t: issues } = useT("issues");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const { TicketChips, Tickets } = useIssueCode();
  const { categoryOf } = useIssueStatuses(wsId);
  const { data: timeline, isSuccess: timelineReady } = useQuery(issueTimelineOptions(issue.id));
  const { data: parent } = useQuery({ ...issueDetailOptions(wsId, issue.parent_issue_id ?? ""), enabled: !!issue.parent_issue_id });
  const detail = useQuery(issueDetailOptions(wsId, issue.id));
  const { mutate: updateIssue } = useUpdateIssue();
  const closed = ["done", "closed"].includes(categoryOf(issue.status));

  return (
    <div data-testid="task-sheet" className="@container/sheet min-h-0 flex-1 overflow-y-auto @3xl/sheet:overflow-hidden">
      <div className="flex min-h-full flex-col @3xl/sheet:h-full @3xl/sheet:flex-row">
        <div className="min-w-0 flex-1 @3xl/sheet:overflow-y-auto">
          <div className="flex flex-col gap-5.5 px-7 pt-5.5 pb-12">
            <IssueDuplicateBanner
              issue={issue}
              onUnmark={() =>
                updateIssue(
                  { id: issue.id, status: "todo" },
                  { onSuccess: () => toast.success(issues(($) => $.duplicates.unmark_toast)) },
                )
              }
            />
            <IssueStandbyBanner issue={issue} guest={guest} />
            <header className="flex min-w-0 flex-col gap-2">
              {guest ? (
                <h2 className="text-title-lg font-semibold text-balance">{issue.title}</h2>
              ) : (
                <IssueTitle issue={issue} className="text-title-lg font-semibold" />
              )}
              {!guest && (TicketChips ? <TicketChips issueId={issue.id} /> : Tickets && <Tickets issueId={issue.id} />)}
              {issue.source_context && (
                <SourceContextBadge
                  context={issue.source_context}
                  parentIssue={parent ?? null}
                  refetchIssue={async () => {
                    const result = await detail.refetch();
                    return result.isError ? null : (result.data ?? null);
                  }}
                />
              )}
              {!guest && (
                <div className="empty:hidden">
                  <HoldNotice issueId={issue.id} />
                </div>
              )}
            </header>
            <SheetSection title={t(($) => $.task_sheet.request)}>
              <TaskDescription issue={issue} readOnly={guest} footer={<Reactions issue={issue} />} />
            </SheetSection>
            <StudioPath issue={issue} guest={guest} actionsElsewhere={actionsElsewhere} />
            {timelineReady ? (
              <div className="empty:hidden">
                <CriteriaSection
                  issue={issue}
                  timeline={timeline}
                  table="bare"
                  readOnly={guest}
                  onComment={(commentId) => push(`${paths.issueDetail(issueRouteRef(issue))}#comment-${commentId}`)}
                />
              </div>
            ) : null}
            <SubTasks issue={issue} readOnly={false} guest={guest} />
            <Delivered issue={issue} guest={guest} />
            <Activity issue={issue} guest={guest} onOpenChat={onOpenChat} />
          </div>
        </div>
        <aside
          aria-label={t(($) => $.task_sheet.properties_label)}
          className="min-w-0 border-t bg-muted/20 @3xl/sheet:w-64 @3xl/sheet:shrink-0 @3xl/sheet:overflow-y-auto @3xl/sheet:border-t-0 @3xl/sheet:border-l"
        >
          <SheetSide issue={issue} guest={guest} closed={closed} />
        </aside>
      </div>
    </div>
  );
}

function Reactions({ issue }: { issue: Issue }) {
  const { t } = useT("issues");
  const userId = useAuthStore((s) => s.user?.id);
  const { getActorName } = useActorName();
  const { reactions, toggleReaction } = useIssueReactions(issue.id, userId);
  return (
    <ReactionBar reactions={reactions} currentUserId={userId} onToggle={toggleReaction} getActorName={getActorName} pickerLabel={t(($) => $.comment.add_reaction)} />
  );
}

/** Pull requests, running environments and delivered files, in the task page's own sections. */
function Delivered({ issue, guest }: { issue: Issue; guest: boolean }) {
  const { t } = useT("factory");
  const { t: issues } = useT("issues");
  const wsId = useWorkspaceId();
  const github = useGitHubSettings();
  const [pullsOpen, setPullsOpen] = useColumnFold("pull_requests");
  // A section hides while it holds nothing; these bring it up with its form.
  const [reveal, setReveal] = useState<"pull_requests" | "environments" | null>(null);
  const deliverables = useDeliverables(issue);
  const pulls = useQuery({ ...issuePullRequestsOptions(issue.id), enabled: !guest && github.prSidebar });
  const environments = useQuery({ ...issueEnvironmentsOptions(wsId, issue.id), enabled: !guest });
  const hasPulls = (pulls.data?.pull_requests.length ?? 0) > 0;
  const env = environments.data;
  const hasEnvironments = !!env && env.environments.length + (env.pending_starts?.length ?? 0) + (env.failed_starts?.length ?? 0) > 0;
  const canStart = !!env && (env.configs ?? []).some((config) => config.environments.length > 0);
  const empty = deliverables.files.length === 0 && (guest || (!hasPulls && !hasEnvironments && reveal === null));
  const adders: ReactNode = !guest && (
    <>
      {github.prSidebar && pulls.isSuccess && !hasPulls && !!pulls.data.auto_complete && (
        <Button variant="ghost" size="xs" onClick={() => setReveal("pull_requests")}>
          <GitPullRequest />
          {t(($) => $.task_sheet.link_pull)}
        </Button>
      )}
      {!hasEnvironments && canStart && (
        <Button variant="ghost" size="xs" onClick={() => setReveal("environments")}>
          <Server />
          {t(($) => $.task_sheet.start_environment)}
        </Button>
      )}
    </>
  );

  return (
    <SheetSection
      title={issues(($) => $.deliverables.section_title)}
      loading={deliverables.loading}
      onRetry={deliverables.failed ? deliverables.retry : undefined}
      actions={adders}
    >
      {empty && <p className="text-label text-muted-foreground">{t(($) => $.task_sheet.no_deliverables)}</p>}
      <div className="rounded-card border bg-card p-1 empty:hidden">
        {!guest && github.prSidebar && (
          <PullRequestsSection
            issueId={issue.id}
            identifier={issue.identifier}
            open={pullsOpen}
            onOpenChange={setPullsOpen}
            reveal={reveal === "pull_requests"}
            onRevealEnd={() => setReveal(null)}
          />
        )}
        {!guest && (
          <IssueEnvironmentsSection
            issueId={issue.id}
            assigneeType={issue.assignee_type}
            assigneeId={issue.assignee_id}
            reveal={reveal === "environments"}
            onRevealEnd={() => setReveal(null)}
          />
        )}
        <DeliverableFiles issue={issue} deliverables={deliverables} />
      </div>
    </SheetSection>
  );
}
