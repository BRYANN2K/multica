"use client";

/** The sub-tasks of a task, in the task page's own rows: same pickers, menu, selection and batch actions. */

import { Fragment } from "react";
import { useQuery } from "@tanstack/react-query";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueBehavesAs } from "@multica/core/issues";
import { childIssueProgressOptions, childIssuesOptions } from "@multica/core/issues/queries";
import { useSubIssueDisplayStore } from "@multica/core/issues/stores";
import { propertyListOptions } from "@multica/core/properties";
import type { Issue, IssueProperty } from "@multica/core/types";
import { Plus } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
import { useT } from "../../../i18n";
import { IssueContextMenuProvider, useIssueActions } from "../../../issues/actions";
import { BatchActionToolbar } from "../../../issues/components/batch-action-toolbar";
import { groupSubIssuesByStage, SubIssueDisplayPopover, SubIssueRow } from "../../../issues/components/issue-detail";
import { IssueSurfaceSelectionProvider, useCreateIssueSurfaceSelection } from "../../../issues/surface/selection-context";
import { SheetSection } from "./section";

const NONE: Issue[] = [];
const NO_PROPERTIES: IssueProperty[] = [];

export function SubTasks({ issue, readOnly, guest }: { issue: Issue; readOnly: boolean; guest: boolean }) {
  const { t } = useT("factory");
  const { t: issues } = useT("issues");
  const wsId = useWorkspaceId();
  const locked = readOnly || guest;
  const query = useQuery(childIssuesOptions(wsId, issue.id));
  const children = query.data ?? NONE;
  const { data: progress } = useQuery({ ...childIssueProgressOptions(wsId), enabled: children.length > 0 });
  const { data: properties = NO_PROPERTIES } = useQuery(propertyListOptions(wsId, true));
  const rowProps = useSubIssueDisplayStore((s) => s.rowProperties);
  const shownProperties = useSubIssueDisplayStore((s) => s.rowPropertyIds);
  const live = properties.filter((p) => !p.archived);
  const custom = shownProperties.flatMap((id) => live.find((p) => p.id === id) ?? []);
  const selection = useCreateIssueSurfaceSelection(`task-sheet:${issue.id}`);
  const actions = useIssueActions(issue);
  const done = children.filter((child) => issueBehavesAs(child, "done")).length;
  const chosen = children.filter((child) => selection.selectedIds.has(child.id)).length;
  const staged = children.some((child) => child.stage != null);
  const add = !locked && (
    <IconButton size="icon-xs" label={issues(($) => $.detail.add_sub_issue_aria)} onClick={() => actions.openCreateSubIssue()}>
      <Plus />
    </IconButton>
  );

  if (query.isSuccess && children.length === 0) {
    if (locked) return null;
    return (
      <Button variant="ghost" size="xs" className="-ml-2 self-start text-muted-foreground" onClick={() => actions.openCreateSubIssue()}>
        <Plus />
        {issues(($) => $.detail.add_sub_issues)}
      </Button>
    );
  }
  return (
    <SheetSection
      title={issues(($) => $.detail.sub_issues_label)}
      note={query.data ? t(($) => $.task_sheet.done_of, { done, total: children.length }) : undefined}
      loading={query.isPending}
      onRetry={query.isError ? () => void query.refetch() : undefined}
      actions={
        <>
          {!locked && children.length > 0 && (
            <Checkbox
              checked={chosen === children.length}
              indeterminate={chosen > 0 && chosen < children.length}
              onCheckedChange={() => {
                const ids = children.map((child) => child.id);
                if (chosen === children.length) selection.deselect(ids);
                else selection.select(ids);
              }}
              aria-label={issues(($) => $.detail.select_all_sub_issues_aria)}
            />
          )}
          <SubIssueDisplayPopover workspaceProperties={live} />
          {add}
        </>
      }
    >
      <IssueContextMenuProvider>
        <IssueSurfaceSelectionProvider selection={selection}>
          {!locked && <BatchActionToolbar issues={children} placement="inline" clearSelectionOnApply />}
          <div className="divide-y divide-border/60 overflow-hidden rounded-card border bg-card">
            {groupSubIssuesByStage(children).map(({ stage, items }) => (
              <Fragment key={stage ?? "unstaged"}>
                {staged && (
                  <div className="bg-muted/40 px-3 py-1 text-micro font-medium tracking-wider text-muted-foreground uppercase">
                    {stage == null ? issues(($) => $.stage.none) : issues(($) => $.stage.value, { n: stage })}
                  </div>
                )}
                {items.map((child) => (
                  <SubIssueRow key={child.id} child={child} childProgress={progress?.get(child.id)} rowProps={rowProps} customProperties={custom} guest={locked} />
                ))}
              </Fragment>
            ))}
          </div>
        </IssueSurfaceSelectionProvider>
      </IssueContextMenuProvider>
    </SheetSection>
  );
}
