"use client";

/**
 * The task's document: its request, its criteria and what it delivered. Once the
 * task went through the live design canvas, what it designed is the document.
 */

import { useQuery } from "@tanstack/react-query";
import { followsCanvas } from "@multica/core/factory/step-view";
import { workflowForLane } from "@multica/core/factory/task-steps";
import { issueTimelineOptions } from "@multica/core/issues/queries";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { FileText, Package } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { useT } from "../../i18n";
import { CriteriaSection } from "../../issues/components/criteria/criteria-section";
import { useNavigation } from "../../navigation";
import { DeliverableFiles, useDeliverables } from "./sheet/deliverables";
import { TaskDescription } from "./sheet/description";
import { CanvasDocumentsView, CanvasFramesSection } from "./canvas-docs-view";
import { useProjectCanvas } from "./use-design-docs";
import { ViewBox, ViewFailed, ViewLoading, ViewPage } from "./shell";
import type { TaskViewProps } from "./types";

export function DocumentView(props: TaskViewProps) {
  const { issue, stepKey = issue.status } = props;
  const { workflow, canvasUrl, resources } = useProjectCanvas(issue);
  const designed = !!workflow && followsCanvas(workflowForLane(workflow, issue.lane_key, issue.status).steps as { status_key: string; view?: string }[], stepKey);
  if (designed && issue.project_id && resources.isPending) return <ViewLoading />;
  return designed && canvasUrl ? <CanvasDocumentsView {...props} /> : <TaskDocument {...props} />;
}

function TaskDocument({ issue, stepName, readOnly, guest, onOpenSheet }: TaskViewProps) {
  const { t } = useT("factory");
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const timeline = useQuery(issueTimelineOptions(issue.id));
  const deliverables = useDeliverables(issue);

  if (timeline.isPending) return <ViewLoading />;
  if (timeline.isError) return <ViewFailed onRetry={() => void timeline.refetch()} />;
  return (
    <ViewPage title={stepName} lead={t(($) => $.view.document.lead)}>
      <ViewBox icon={FileText} title={t(($) => $.task_sheet.request)} aside={<Button variant="ghost" size="xs" onClick={onOpenSheet}>{t(($) => $.view.open_sheet)}</Button>}>
        <TaskDescription issue={issue} readOnly={readOnly} />
      </ViewBox>
      <div className="empty:hidden">
        <CriteriaSection
          issue={issue}
          timeline={timeline.data}
          table
          readOnly={readOnly}
          onComment={(commentId) => push(`${paths.issueDetail(issueRouteRef(issue))}#comment-${commentId}`)}
        />
      </div>
      <CanvasFramesSection issue={issue} readOnly={readOnly} guest={guest} hideWhenUnlinked />
      <ViewBox icon={Package} title={t(($) => $.view.document.delivered)} aside={deliverables.files.length || undefined}>
        {deliverables.failed ? (
          <p role="alert" className="flex items-center gap-2 text-label text-muted-foreground">
            {t(($) => $.view.failed)}
            <Button size="xs" variant="outline" onClick={deliverables.retry}>
              {t(($) => $.view.retry)}
            </Button>
          </p>
        ) : deliverables.files.length === 0 ? (
          <p className="text-label text-muted-foreground">{deliverables.loading ? t(($) => $.view.loading) : t(($) => $.task_sheet.no_deliverables)}</p>
        ) : (
          <div className="-mx-2">
            <DeliverableFiles issue={issue} deliverables={deliverables} />
          </div>
        )}
      </ViewBox>
    </ViewPage>
  );
}
