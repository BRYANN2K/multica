"use client";

import { useQuery } from "@tanstack/react-query";
import { issueDetailOptions, issueDuplicatesOptions } from "@multica/core/issues/queries";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { Workflow } from "@multica/ui/icons";
import { useStatusLabel } from "../../issues/utils/status-label";
import { issueRelations } from "../../issues/utils/relations";
import { AppLink } from "../../navigation";
import { useT } from "../../i18n";
import { useBlockIssue, usePanelContext } from "../panel-context";
import { BlockFrame, ROW_BUTTON, type BlockProps } from "./frame";

export function RelationsBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  const { wsId } = usePanelContext();
  const paths = useWorkspacePaths();
  const statusLabel = useStatusLabel(wsId);
  const issue = useBlockIssue(block);
  const { data } = useQuery({ ...issueDuplicatesOptions(wsId, issue?.id ?? ""), enabled: !!issue });
  const { data: parent } = useQuery({ ...issueDetailOptions(wsId, issue?.parent_issue_id ?? ""), enabled: !!issue?.parent_issue_id });
  if (!issue) return null;
  const { blockedBy, blocking, duplicates } = issueRelations(issue, data?.duplicates);
  const rows = [
    ...(parent ? [{ kind: "parent" as const, other: parent }] : []),
    ...blockedBy.map((other) => ({ kind: "blocked_by" as const, other })),
    ...blocking.map((other) => ({ kind: "blocking" as const, other })),
    ...duplicates.map((other) => ({ kind: "duplicate" as const, other })),
  ];
  if (rows.length === 0) return null;
  return (
    <BlockFrame block={block} title={t(($) => $.block.relations)} icon={Workflow}>
      {rows.map(({ kind, other }) => (
        <AppLink key={`${kind}-${other.id}`} href={paths.issueDetail(issueRouteRef(other))} className={ROW_BUTTON}>
          <span className="shrink-0 text-muted-foreground">{t(($) => $.relations[kind])}</span>
          <span className="min-w-0 flex-1 truncate">{other.title}</span>
          <span className="shrink-0 text-muted-foreground">{statusLabel(other.status)}</span>
        </AppLink>
      ))}
    </BlockFrame>
  );
}
