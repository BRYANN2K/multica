"use client";

/** Each criterion of the request, the proof given for it and its verdict. */

import { useQuery } from "@tanstack/react-query";
import { issueTimelineOptions } from "@multica/core/issues/queries";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import type { TimelineEntry } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { ListChecks } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { useT } from "../../i18n";
import { CriteriaSection, useCardCriteria } from "../../issues/components/criteria/criteria-section";
import { useIssueCases } from "../../issues/components/criteria/cases";
import { useTaskWorkflow } from "../../issues/components/task-flow";
import { useNavigation } from "../../navigation";
import { CasesBox } from "./case-boxes";
import { ViewEmpty, ViewFailed, ViewLoading, ViewPage } from "./shell";
import type { TaskViewProps } from "./types";

const NO_TIMELINE: TimelineEntry[] = [];

export function CriteriaView({ issue, stepKey = issue.status, readOnly, onOpenSheet }: TaskViewProps) {
  const { t } = useT("factory");
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const timeline = useQuery(issueTimelineOptions(issue.id));
  const { getAgentName } = useActorName();
  const { cases } = useIssueCases(issue, stepKey);
  const holder = useTaskWorkflow(issue)?.steps.find((s) => s.status_key === stepKey)?.handler;
  const agent = issue.status === stepKey && issue.assignee_type === "agent" ? issue.assignee_id : holder?.type === "agent" ? holder.id : null;
  const { rows, unread } = useCardCriteria(issue, timeline.data ?? NO_TIMELINE);

  if (timeline.isPending) return <ViewLoading />;
  if (timeline.isError) return <ViewFailed onRetry={() => void timeline.refetch()} />;
  if (rows.length === 0 && unread.length === 0 && cases.length === 0) {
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
    <ViewPage title={t(($) => $.view.criteria.title)} lead={agent ? t(($) => $.view.criteria.lead_agent, { agent: getAgentName(agent) }) : t(($) => $.view.criteria.lead)}>
      <CriteriaSection
        issue={issue}
        timeline={timeline.data}
        table
        readOnly={readOnly}
        onComment={(commentId) => push(`${paths.issueDetail(issueRouteRef(issue))}#comment-${commentId}`)}
      />
      <CasesBox issue={issue} stepKey={stepKey} />
    </ViewPage>
  );
}
