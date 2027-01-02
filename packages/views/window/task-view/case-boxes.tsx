"use client";

/** What a run tried beyond the criteria: as a list to go through, and as what it broke. */

import { useActorName } from "@multica/core/workspace/hooks";
import type { Issue } from "@multica/core/types";
import { Bug, Check, CircleHelp, Clock, SmilePlus, Sparkles, X } from "@multica/ui/icons";
import { useT } from "../../i18n";
import { isPlayed, useIssueCases, type CaseState, type IssueCases, type ShownCase } from "../../issues/components/criteria/cases";
import { ViewBox, ViewLine } from "./shell";

const ICON = { broke: X, passed: Check, running: Clock, todo: Clock } satisfies Record<CaseState, unknown>;

function CaseLine({ found }: { found: ShownCase }) {
  const { t } = useT("factory");
  const note = found.note || (found.state === "running" ? t(($) => $.view.cases.running) : found.state === "todo" ? t(($) => $.view.cases.todo) : undefined);
  return (
    <ViewLine icon={ICON[found.state]} tone={found.state === "broke" ? "warning" : "muted"} note={note} badge={found.blocking ? t(($) => $.view.cases.blocks) : undefined}>
      <span dir="auto">{found.criterion}</span>
    </ViewLine>
  );
}

/** The cases of one step, in the order they were planned. Nothing without any. */
export function CasesBox({ issue, stepKey }: { issue: Issue; stepKey: string }) {
  const { t } = useT("factory");
  const { cases } = useIssueCases(issue, stepKey);
  if (cases.length === 0) return null;
  return (
    <ViewBox
      icon={Sparkles}
      title={t(($) => $.view.cases.title)}
      aside={t(($) => $.view.review.held, { held: cases.filter(isPlayed).length, total: cases.length })}
    >
      {cases.map((found) => (
        <CaseLine key={found.id} found={found} />
      ))}
    </ViewBox>
  );
}

const RANK: Record<CaseState, number> = { broke: 0, passed: 1, running: 2, todo: 3 };

/** What was broken, worst first, then what bothers. */
export function BrokenBoxes({ found: { cases, annoyances } }: { found: IssueCases }) {
  const { t } = useT("factory");
  const { getAgentName } = useActorName();
  const broke = cases.filter((c) => c.state === "broke").length;
  // Named only when one agent did it all.
  const by = cases[0]?.author_type === "agent" && cases.every((c) => c.author_id === cases[0]!.author_id) ? getAgentName(cases[0].author_id) : "";
  const title = broke > 0
    ? by ? t(($) => $.view.cases.broke_by, { agent: by }) : t(($) => $.view.cases.broke)
    : by ? t(($) => $.view.cases.tried_by, { agent: by }) : t(($) => $.view.cases.tried);
  return (
    <>
      {cases.length > 0 && (
        <ViewBox icon={Bug} title={title} aside={broke > 0 ? t(($) => $.view.cases.to_see, { count: broke }) : cases.length} tone={broke > 0 ? "warning" : "muted"}>
          {cases
            .toSorted((a, b) => RANK[a.state] - RANK[b.state] || Number(b.blocking) - Number(a.blocking))
            .map((c) => (
              <CaseLine key={c.id} found={c} />
            ))}
        </ViewBox>
      )}
      {annoyances.length > 0 && (
        <ViewBox icon={SmilePlus} title={t(($) => $.view.cases.annoys)} aside={annoyances.length}>
          {annoyances.map((a) => (
            <ViewLine key={a.id} icon={CircleHelp} note={a.note || undefined}>
              <span dir="auto">{a.criterion}</span>
            </ViewLine>
          ))}
        </ViewBox>
      )}
    </>
  );
}
