"use client";

/**
 * Beside the sheet: properties, links, runs and actions. Every value is changed
 * with the task page's own pickers, sections and menu, so the same writes and
 * permissions apply.
 */

import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@multica/core/auth";
import { useWorkspaceId } from "@multica/core/hooks";
import { useFeatureEnabled } from "@multica/core/config";
import { PLUGINS_V1_FLAG } from "@multica/core/feature-flags";
import { childIssuesOptions, issueDetailOptions, issueTasksOptions, issueTimelineOptions } from "@multica/core/issues/queries";
import { propertyListOptions } from "@multica/core/properties";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import type { Issue, IssueProperty } from "@multica/core/types";
import { agentListOptions, memberListOptions } from "@multica/core/workspace/queries";
import { Lock, MoreHorizontal, SlidersHorizontal } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { IconButton } from "@multica/ui/components/common/icon-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { Popover, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { useDurationFormat } from "../../../common/duration";
import { PropRow } from "../../../common/prop-row";
import { PropertyIcon } from "../../../common/property-icon";
import { historyOf } from "../../../factory/history";
import { useT } from "../../../i18n";
import { IssueActionsDropdown, useIssueActions, useArchivedInboxItemId } from "../../../issues/actions";
import { ExecutionLogSection } from "../../../issues/components/execution-log-section";
import { IssueAppsSection } from "../../../issues/components/issue-apps-section";
import { IssueRelationsSection } from "../../../issues/components/issue-blockers";
import { IssueWorkflowPropRow, SubscriberPopoverContent } from "../../../issues/components/issue-detail";
import { isDuplicateIssue } from "../../../issues/components/issue-duplicates";
import { IssueSidebarAddRow, useIssueSidebarAddables, type IssueSidebarAddable } from "../../../issues/components/issue-sidebar-add-row";
import { IssueSidebarFooter } from "../../../issues/components/issue-sidebar-footer";
import { IssueSidebarPropertyGrid } from "../../../issues/components/issue-sidebar-section";
import { MetadataSection } from "../../../issues/components/metadata-section";
import { AssigneePicker } from "../../../issues/components/pickers/assignee-picker";
import { CustomPropertyValueEditor } from "../../../issues/components/pickers/custom-property-picker";
import { DueDatePicker } from "../../../issues/components/pickers/due-date-picker";
import { LabelPicker } from "../../../issues/components/pickers/label-picker";
import { PriorityPicker } from "../../../issues/components/pickers/priority-picker";
import { maxSiblingStage, StagePicker } from "../../../issues/components/pickers/stage-picker";
import { StartDatePicker } from "../../../issues/components/pickers/start-date-picker";
import { StatusPicker } from "../../../issues/components/pickers/status-picker";
import { QuickActionsSection } from "../../../issues/components/quick-actions-section";
import { LanePicker, laneOf, useTaskWorkflow } from "../../../issues/components/task-flow";
import { WakeupsSection } from "../../../issues/components/wakeups-section";
import { useIssueSubscribers } from "../../../issues/hooks/use-issue-subscribers";
import { AppLink } from "../../../navigation";
import { PluginPanelSection } from "../../../plugins";
import { IssueProjectPicker } from "../../../projects/components/issue-project-picker";

const NO_PROPERTIES: IssueProperty[] = [];

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col">
      <h3 className="mb-1 text-caption font-semibold text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

/** A label and what it says, as a line of the side. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-7 min-w-0 items-center justify-between gap-2 text-label">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 truncate text-right font-medium">{children}</span>
    </div>
  );
}

export function SheetSide({ issue, guest, closed }: { issue: Issue; guest: boolean; closed: boolean }) {
  const actions = useIssueActions(issue);
  // An empty section the reader picked from the add row, shown until its form closes.
  const [reveal, setReveal] = useState<IssueSidebarAddable | null>(null);
  const pluginsEnabled = useFeatureEnabled(PLUGINS_V1_FLAG, false);

  return (
    <div className="flex flex-col gap-4.5 px-4 py-5">
      <Properties issue={issue} guest={guest} closed={closed} reveal={reveal} onReveal={setReveal} />
      <Links issue={issue} guest={guest} />
      {!guest && (
        <>
          <Runs issue={issue} />
          <WakeupsSection
            issueId={issue.id}
            closed={closed}
            defaultAgentId={issue.assignee_type === "agent" ? (issue.assignee_id ?? undefined) : undefined}
            reveal={reveal === "wakeups"}
            onRevealEnd={() => setReveal(null)}
          />
          <QuickActionsSection issueId={issue.id} />
          <IssueAppsSection issueId={issue.id} />
          {pluginsEnabled && <PluginPanelSection issueId={issue.id} />}
          <MetadataSection metadata={issue.metadata ?? {}} />
        </>
      )}
      <Actions issue={issue} guest={guest} actions={actions} />
      {!guest && <IssueSidebarFooter issue={issue} />}
    </div>
  );
}

function Properties({
  issue,
  guest,
  closed,
  onReveal,
  reveal,
}: {
  issue: Issue;
  guest: boolean;
  closed: boolean;
  reveal: IssueSidebarAddable | null;
  onReveal: (section: IssueSidebarAddable) => void;
}) {
  const { t } = useT("factory");
  const { t: issues } = useT("issues");
  const wsId = useWorkspaceId();
  const actions = useIssueActions(issue);
  const update = actions.updateField;
  const workflow = useTaskWorkflow(issue);
  const { data: siblings } = useQuery({
    ...childIssuesOptions(wsId, issue.parent_issue_id ?? ""),
    enabled: !!issue.parent_issue_id,
  });
  const { data: properties = NO_PROPERTIES } = useQuery(propertyListOptions(wsId, true));
  const addables = useIssueSidebarAddables({ issueId: issue.id, closed, enabled: !guest, pullRequestsAvailable: false });
  const [added, setAdded] = useState<readonly string[]>([]);
  const [opening, setOpening] = useState<string | null>(null);
  const shown = properties.filter((p) => issue.properties?.[p.id] !== undefined || added.includes(p.id));
  // Nothing lets a guest change a value: it is shown, locked.
  const value = (node: ReactNode) =>
    guest ? (
      <>
        <div inert className="flex min-w-0 flex-1 items-center">{node}</div>
        <Lock className="size-3 shrink-0 text-faint-foreground" aria-hidden />
      </>
    ) : (
      node
    );
  const row = (label: string, node: ReactNode) => (
    <PropRow interactive={!guest} label={label}>
      {value(node)}
    </PropRow>
  );
  const lane = laneOf(workflow, issue);

  return (
    <Group title={issues(($) => $.detail.section_properties)}>
      {/* Values sit at the right edge, and the rows at the side's own margin. */}
      <div className="[&>div]:px-0 [&_.col-span-2>div]:justify-end [&_.col-span-2>div>*]:min-w-0">
      <IssueSidebarPropertyGrid>
        {row(
          t(($) => $.task_sheet.step),
          <StatusPicker
            status={issue.status}
            onUpdate={update}
            align="start"
            projectId={issue.project_id}
            issue={issue}
            onMarkDuplicate={actions.openMarkDuplicate}
            isDuplicate={isDuplicateIssue(issue)}
          />,
        )}
        {row(
          t(($) => $.task_sheet.held_by),
          <AssigneePicker assigneeType={issue.assignee_type} assigneeId={issue.assignee_id} onUpdate={update} align="start" />,
        )}
        {lane && (
          <PropRow interactive={!guest} label={t(($) => $.task_sheet.lane)}>
            {guest ? <span className="truncate">{lane.name}</span> : <LanePicker issue={issue} />}
          </PropRow>
        )}
        {row(issues(($) => $.detail.prop_priority), <PriorityPicker priority={issue.priority} onUpdate={update} align="start" />)}
        {(!guest || issue.project_id) &&
          row(issues(($) => $.detail.prop_project), <IssueProjectPicker projectId={issue.project_id} onUpdate={update} issue={issue} />)}
        {!guest && (
          <>
            <IssueWorkflowPropRow issue={issue} label={issues(($) => $.workflows.project.label)} />
            {issue.parent_issue_id &&
              row(
                // Not the issues' own word: in some languages it is the word for a step.
                t(($) => $.task_sheet.stage),
                <StagePicker stage={issue.stage} onUpdate={update} maxStage={maxSiblingStage(siblings ?? [])} align="start" />,
              )}
            {row(issues(($) => $.detail.prop_start_date), <StartDatePicker startDate={issue.start_date} onUpdate={update} />)}
            {row(issues(($) => $.detail.prop_due_date), <DueDatePicker dueDate={issue.due_date} onUpdate={update} />)}
          </>
        )}
        {(!guest || (issue.labels?.length ?? 0) > 0) &&
          row(issues(($) => $.detail.prop_labels), <LabelPicker issueId={issue.id} issue={issue} align="start" />)}
        {!guest &&
          shown.map((p) => (
            <PropRow
              key={p.id}
              label={
                <>
                  <PropertyIcon property={p} className="size-3.5 text-caption" />
                  <span className="min-w-0 truncate">{p.name}</span>
                </>
              }
            >
              <CustomPropertyValueEditor issue={issue} property={p} defaultOpen={opening === p.id} />
            </PropRow>
          ))}
        {!guest && (
          <IssueSidebarAddRow
            issue={issue}
            properties={[]}
            sections={addables.filter((section) => section !== reveal)}
            customProperties={properties
              .filter((p) => !p.archived && !shown.includes(p))
              .map((p) => ({
                id: p.id,
                label: p.name,
                icon: p.icon ? <PropertyIcon property={p} className="size-3.5 text-caption" /> : <SlidersHorizontal className="size-3.5" />,
              }))}
            onAddProperty={() => {}}
            onAddSection={onReveal}
            onAddCustomProperty={(id) => {
              setAdded((now) => [...now, id]);
              setOpening(id);
            }}
          />
        )}
      </IssueSidebarPropertyGrid>
      </div>
      {guest && <p className="pt-2 text-caption text-muted-foreground">{issues(($) => $.detail.guest_readonly_note)}</p>}
    </Group>
  );
}

function Links({ issue, guest }: { issue: Issue; guest: boolean }) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const actions = useIssueActions(issue);
  const workflow = useTaskWorkflow(issue);
  const { data: parent } = useQuery({ ...issueDetailOptions(wsId, issue.parent_issue_id ?? ""), enabled: !!issue.parent_issue_id });
  const { data: siblings } = useQuery({ ...childIssuesOptions(wsId, issue.parent_issue_id ?? ""), enabled: !!issue.parent_issue_id });
  const { data: timeline } = useQuery(issueTimelineOptions(issue.id));
  const waiting = (issue.blocked_by ?? []).filter((blocker) => !blocker.closed);
  const order = (workflow?.steps ?? []).map((s) => s.status_key).filter((k) => !["blocked", "done", "cancelled"].includes(k));
  const returns = timeline ? (historyOf(timeline, issue, order).returns.get(issue.status) ?? 0) : null;
  const limit = workflow?.steps.find((s) => s.status_key === issue.status)?.max_returns;
  const none = <span className="text-muted-foreground">{t(($) => $.task_sheet.none)}</span>;

  return (
    <Group title={t(($) => $.task_sheet.links)}>
      <Fact label={t(($) => $.task_sheet.parent)}>
        {parent ? (
          <AppLink href={paths.issueDetail(issueRouteRef(parent))} className="hover:underline" title={parent.title}>
            {parent.identifier}
          </AppLink>
        ) : guest || issue.parent_issue_id ? (
          none
        ) : (
          <button type="button" onClick={actions.openSetParent} className="rounded-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            {t(($) => $.task_sheet.none)}
          </button>
        )}
      </Fact>
      <Fact label={t(($) => $.task_sheet.waiting_on)}>
        {waiting.length > 0 ? (
          <span className="text-warning">{waiting.map((blocker) => blocker.identifier).join(", ")}</span>
        ) : guest ? (
          none
        ) : (
          <button type="button" onClick={actions.openAddBlocker} className="rounded-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            {t(($) => $.task_sheet.nothing)}
          </button>
        )}
      </Fact>
      {returns !== null && (
        <Fact label={t(($) => $.task_sheet.returns)}>
          {limit ? t(($) => $.task_sheet.returns_of, { count: returns, max: limit }) : returns}
        </Fact>
      )}
      {!guest && (
        <div className="-mx-2">
          <IssueRelationsSection issue={issue} siblings={siblings ?? []} onUpdate={actions.updateField} />
        </div>
      )}
    </Group>
  );
}

function Runs({ issue }: { issue: Issue }) {
  const { t } = useT("factory");
  const { formatDuration } = useDurationFormat();
  const { data: tasks } = useQuery(issueTasksOptions(issue.id));
  const { data: children } = useQuery(childIssuesOptions(useWorkspaceId(), issue.id));
  const spent = (tasks ?? []).reduce(
    (sum, task) => sum + (task.started_at ? (task.completed_at ? Date.parse(task.completed_at) : Date.now()) - Date.parse(task.started_at) : 0),
    0,
  );
  return (
    <div className="empty:hidden">
      <div className="-mx-2">
        <ExecutionLogSection issueId={issue.id} identifier={issue.identifier} issueTitle={issue.title} hasChildren={(children?.length ?? 0) > 0} defaultOpen={false} />
      </div>
      {!!tasks?.length && <Fact label={t(($) => $.task_sheet.agent_time)}>{formatDuration(spent)}</Fact>}
    </div>
  );
}

function Actions({ issue, guest, actions }: { issue: Issue; guest: boolean; actions: ReturnType<typeof useIssueActions> }) {
  const { t } = useT("factory");
  const { t: issues } = useT("issues");
  const { t: common } = useT("common");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const userId = useAuthStore((s) => s.user?.id);
  const archivedInboxItemId = useArchivedInboxItemId(issue.id, true);
  const { data: members = [] } = useQuery(memberListOptions(wsId));
  const { data: agents = [] } = useQuery(agentListOptions(wsId));
  const { data: children } = useQuery(childIssuesOptions(wsId, issue.id));
  const { subscribers, isSubscribed, subscriptionKnown, togglePending, subtreePending, toggleSubscribe, toggleSubscriber, unsubscribeFromSubtree } =
    useIssueSubscribers(issue.id, userId);
  const line = "w-full justify-start px-1.5 -mx-1.5";
  // With sub-tasks, leaving has two scopes and the reader picks one.
  const leavingSubtree = isSubscribed && !(children && children.length === 0);
  const busy = togglePending || subtreePending || !userId;

  return (
    <Group title={t(($) => $.task_sheet.actions)}>
      <Button variant="ghost" size="sm" className={line} onClick={actions.copyLink}>
        {t(($) => $.task_sheet.copy_link)}
      </Button>
      {subscriptionKnown &&
        (leavingSubtree ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="sm" className={line} disabled={busy} />}>
              {issues(($) => $.detail.unsubscribe)}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuItem onClick={toggleSubscribe}>{issues(($) => $.detail.unsubscribe_this)}</DropdownMenuItem>
              <DropdownMenuItem onClick={unsubscribeFromSubtree}>{issues(($) => $.detail.unsubscribe_subtree)}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <Button variant="ghost" size="sm" className={line} disabled={busy} onClick={toggleSubscribe}>
            {isSubscribed ? issues(($) => $.detail.unsubscribe) : issues(($) => $.detail.subscribe)}
          </Button>
        ))}
      <Popover>
        <PopoverTrigger render={<Button variant="ghost" size="sm" className={line} />}>
          {t(($) => $.task_sheet.subscribers, { count: subscribers.length })}
        </PopoverTrigger>
        <SubscriberPopoverContent
          members={members}
          agents={agents}
          subscribers={subscribers}
          toggleSubscriber={toggleSubscriber}
          togglesDisabled={!subscriptionKnown || togglePending || !userId}
          t={issues}
        />
      </Popover>
      {!guest && (
        <IssueActionsDropdown
          issue={issue}
          align="end"
          onDeletedFallbackPath={paths.issues()}
          archivedInboxItemId={archivedInboxItemId}
          trigger={
            <IconButton label={common(($) => $.more_actions)} className="self-start text-muted-foreground">
              <MoreHorizontal />
            </IconButton>
          }
        />
      )}
    </Group>
  );
}
