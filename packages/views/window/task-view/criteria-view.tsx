"use client";

/** Each criterion of the request, the proof given for it and its verdict. */

import { useQuery } from "@tanstack/react-query";
import { issueTimelineOptions } from "@multica/core/issues/queries";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import type { TimelineEntry } from "@multica/core/types";
import { ListChecks } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { useT } from "../../i18n";
import { CriteriaSection, useCardCriteria } from "../../issues/components/criteria/criteria-section";
import { useNavigation } from "../../navigation";
import { ViewEmpty, ViewFailed, ViewLoading, ViewPage } from "./shell";
import type { TaskViewProps } from "./types";

const NO_TIMELINE: TimelineEntry[] = [];

export function CriteriaView({ issue, readOnly, onOpenSheet }: TaskViewProps) {
  const { t } = useT("factory");
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const timeline = useQuery(issueTimelineOptions(issue.id));
  const { rows, unread } = useCardCriteria(issue, timeline.data ?? NO_TIMELINE);

  if (timeline.isPending) return <ViewLoading />;
  if (timeline.isError) return <ViewFailed onRetry={() => void timeline.refetch()} />;
  if (rows.length === 0 && unread.length === 0) {
    return (
      <ViewEmpty
        icon={ListChecks}
        title={t(($) => $.view.criteria.none)}
        hint={t(($) => $.view.criteria.none_hint)}
        action={
          <Button variant="outline" size="xs" onClick={onOpenSheet}>
            {t(($) => $.view.open_sheet)}
          </Button>
        }
      />
    );
  }
  return (
    <ViewPage title={t(($) => $.view.criteria.title)} lead={t(($) => $.view.criteria.lead)}>
      <CriteriaSection
        issue={issue}
        timeline={timeline.data}
        table
        readOnly={readOnly}
        onComment={(commentId) => push(`${paths.issueDetail(issueRouteRef(issue))}#comment-${commentId}`)}
      />
    </ViewPage>
  );
}
