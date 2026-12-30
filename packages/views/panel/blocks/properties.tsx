"use client";

import type { ReactNode } from "react";
import { toast } from "sonner";
import { useUpdateIssue } from "@multica/core/issues/mutations";
import type { Issue, UpdateIssueRequest } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { SlidersHorizontal } from "@multica/ui/icons";
import { AssigneePicker } from "../../issues/components/pickers/assignee-picker";
import { DueDatePicker } from "../../issues/components/pickers/due-date-picker";
import { LabelPicker } from "../../issues/components/pickers/label-picker";
import { PriorityPicker } from "../../issues/components/pickers/priority-picker";
import { StatusPicker } from "../../issues/components/pickers/status-picker";
import { useStatusLabel } from "../../issues/utils/status-label";
import { ProjectPicker } from "../../projects/components/project-picker";
import { useT } from "../../i18n";
import { useBlockIssue, usePanelContext } from "../panel-context";
import { BlockFrame, ROW, type BlockProps } from "./frame";

const VALUE = "flex min-w-0 items-center gap-1 overflow-hidden rounded-xs text-left whitespace-nowrap focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring";

function Field({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className={ROW}>
      <span className="w-20 shrink-0 truncate text-muted-foreground">{name}</span>
      {children}
    </div>
  );
}

function Properties({ block, issue }: BlockProps & { issue: Issue }) {
  const { t } = useT("panel");
  const { wsId } = usePanelContext();
  const update = useUpdateIssue();
  const { getActorName } = useActorName();
  const statusLabel = useStatusLabel(wsId);
  const onUpdate = (updates: Partial<UpdateIssueRequest>) =>
    update.mutate({ id: issue.id, ...updates }, { onError: (error) => toast.error(t(($) => $.properties.failed), { description: error.message }) });
  const button = <button type="button" className={VALUE} />;
  return (
    <BlockFrame block={block} title={t(($) => $.block.properties)} icon={SlidersHorizontal}>
      <div className={block.size === "full" ? "grid grid-cols-2 gap-x-3" : "flex flex-col"}>
        <Field name={t(($) => $.properties.status)}>
          <StatusPicker status={issue.status} projectId={issue.project_id} issue={issue} onUpdate={onUpdate} triggerRender={button} trigger={statusLabel(issue.status)} align="start" />
        </Field>
        <Field name={t(($) => $.properties.assignee)}>
          <AssigneePicker
            assigneeType={issue.assignee_type}
            assigneeId={issue.assignee_id}
            onUpdate={onUpdate}
            triggerRender={button}
            trigger={issue.assignee_type && issue.assignee_id ? getActorName(issue.assignee_type, issue.assignee_id) : t(($) => $.properties.nobody)}
            align="end"
          />
        </Field>
        <Field name={t(($) => $.properties.priority)}>
          <PriorityPicker priority={issue.priority} onUpdate={onUpdate} triggerRender={button} align="start" />
        </Field>
        <Field name={t(($) => $.properties.due)}>
          <DueDatePicker dueDate={issue.due_date} onUpdate={onUpdate} triggerRender={button} align="end" />
        </Field>
        <Field name={t(($) => $.properties.project)}>
          <ProjectPicker projectId={issue.project_id} onUpdate={onUpdate} triggerRender={button} align="start" />
        </Field>
      </div>
      <Field name={t(($) => $.properties.labels)}>
        <LabelPicker issueId={issue.id} align="start" triggerRender={button} />
      </Field>
    </BlockFrame>
  );
}

export function PropertiesBlock({ block }: BlockProps) {
  const issue = useBlockIssue(block);
  return issue ? <Properties block={block} issue={issue} /> : null;
}
