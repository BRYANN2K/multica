"use client";

import { useQuery } from "@tanstack/react-query";
import { issueTimelineOptions } from "@multica/core/issues/queries";
import { countHeld } from "@multica/core/issues/proofs";
import type { Issue } from "@multica/core/types";
import { ListChecks } from "@multica/ui/icons";
import { useCardCriteria } from "../../issues/components/criteria/criteria-section";
import { useT } from "../../i18n";
import { useBlockIssue } from "../panel-context";
import { BlockFrame, ROW, StateDot, type BlockProps } from "./frame";

function Criteria({ block, issue }: BlockProps & { issue: Issue }) {
  const { t } = useT("panel");
  const { data: timeline = [] } = useQuery(issueTimelineOptions(issue.id));
  const { rows } = useCardCriteria(issue, timeline);
  if (rows.length === 0) return null;
  return (
    <BlockFrame
      block={block}
      title={t(($) => $.block.criteria)}
      icon={ListChecks}
      aside={<span className="tabular-nums">{t(($) => $.criteria.held, { held: countHeld(rows), total: rows.length })}</span>}
    >
      {rows.map((row) => (
        <div key={row.id} className={ROW}>
          <StateDot tone={row.verdict?.value === "held" ? "success" : row.verdict?.value === "not_held" ? "destructive" : "muted"} />
          <span className="min-w-0 flex-1 truncate" title={row.text ?? row.id}>
            {row.text ?? row.id}
          </span>
          <span className="shrink-0 text-muted-foreground">{t(($) => $.criteria.verdict[row.verdict?.value ?? "unchecked"])}</span>
        </div>
      ))}
    </BlockFrame>
  );
}

export function CriteriaBlock({ block }: BlockProps) {
  const issue = useBlockIssue(block);
  return issue ? <Criteria block={block} issue={issue} /> : null;
}
