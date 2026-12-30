"use client";

import { useMemo } from "react";
import { isTrainLive, trainCandidates } from "@multica/core/projects/train";
import { GitMerge } from "@multica/ui/icons";
import { useT } from "../../i18n";
import { usePlanHost } from "../../projects/components/plan/plan-host";
import { useTrainRuns } from "../../projects/components/plan/train";
import { usePlan } from "../../projects/components/plan/use-plan";
import { useWindowHost } from "../../window";
import { usePanelContext } from "../panel-context";
import { BlockFrame, ROW_BUTTON, type BlockProps } from "./frame";

/** The pull requests of a running merge train, else those approved for the next one, in order. */
export function TrainBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  const { wsId } = usePanelContext();
  const host = useWindowHost();
  const plan = usePlan(wsId);
  const { train } = usePlanHost();
  const runs = useTrainRuns(train);
  const candidates = useMemo(() => trainCandidates(plan.cards, plan.pullsByIssue, plan.workflowOf), [plan.cards, plan.pullsByIssue, plan.workflowOf]);
  const live = runs.filter(isTrainLive);
  const rows = live.length
    ? live.flatMap((run) => run.cars.map((car) => ({ key: `${run.id}-${car.number}`, number: car.number, issueId: car.issueId, state: t(($) => $.train.car[car.state]) })))
    : candidates.flatMap(({ repo, pulls }) =>
        pulls.filter((p) => p.inReview).map((p) => ({ key: `${repo}#${p.number}`, number: p.number, issueId: p.cards[0]!.id, state: t(($) => $.train.ready) })),
      );
  if (rows.length === 0) return null;
  return (
    <BlockFrame block={block} title={t(($) => $.block.train)} icon={GitMerge}>
      {rows.map((row, index) => (
        <button key={row.key} type="button" className={ROW_BUTTON} disabled={!host} onClick={() => host?.open({ kind: "review", issueId: row.issueId })}>
          <span className="w-3 shrink-0 text-muted-foreground tabular-nums">{index + 1}</span>
          <span className="min-w-0 flex-1 truncate tabular-nums">#{row.number}</span>
          <span className="shrink-0 text-muted-foreground">{row.state}</span>
        </button>
      ))}
    </BlockFrame>
  );
}
