"use client";

/** The decision being read: its task and buttons, its steps, then what it asks over its view. */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ApiError } from "@multica/core/api";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueDetailOptions } from "@multica/core/issues/queries";
import type { Issue } from "@multica/core/types";
import { useT } from "../../i18n";
import type { ReadingNote } from "@multica/core/projects/reading-order";
import { DecisionBody, DecisionSlotContext } from "../../projects/components/plan/pilot-detail";
import type { Decision } from "../../projects/components/plan/pilot-model";
import type { Plan } from "../../projects/components/plan/use-plan";
import { StepBar } from "../task-frame";
import { TaskCentre, useStepViewKind } from "../task-view";
import type { DecisionPlace } from "./use-decision-places";

function Header({
  decision,
  actionsRef,
}: {
  decision: Decision;
  actionsRef: (host: HTMLDivElement | null) => void;
}) {
  const { t } = useT("pilot");
  const issue = decision.card?.issue;
  const title = issue?.title ?? (decision.session?.title.trim() || decision.notice?.title || t(($) => $.kind[decision.kind]));
  return (
    <header data-slot="decision-header" className="flex min-h-11.5 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border px-4 py-1.5">
      {issue && <span className="shrink-0 font-mono text-caption text-muted-foreground">{issue.identifier}</span>}
      <h1 className="min-w-0 flex-1 truncate text-body font-semibold" title={title}>
        {title}
      </h1>
      <div ref={actionsRef} className="flex flex-wrap items-center justify-end gap-2" />
    </header>
  );
}

/** The passed step being looked at, said to the bar and the view alike. */
interface Look {
  lookedAt: string | null;
  onLook: (stepKey: string | null) => void;
}

/** The steps of the task, where there is one. */
function Steps({ decision, lookedAt, onLook }: Look & { decision: Decision }) {
  if (!decision.issueId) return null;
  return <StepBar issueId={decision.issueId} lookedAt={lookedAt} onLook={onLook} />;
}

interface BodyProps extends Look {
  decision: Decision;
  plan: Plan;
  places: (decision: Decision) => DecisionPlace;
  note: ReadingNote | undefined;
  actions: HTMLElement | null;
  onDone: () => void;
}

function Body(props: BodyProps) {
  const { decision } = props;
  const wsId = useWorkspaceId();
  const issueId = decision.issueId;
  const detail = useQuery({ ...issueDetailOptions(wsId, issueId ?? ""), enabled: !!issueId });
  const { t } = useT("pilot");
  const deleted = detail.error instanceof ApiError && detail.error.status === 404;
  if (deleted) {
    return (
      <p role="status" className="px-5.5 py-4 text-body text-muted-foreground">
        {t(($) => $.detail.deleted)}
      </p>
    );
  }
  const issue = decision.card?.issue ?? detail.data;
  return issue ? <WithView {...props} issue={issue} /> : <Asked {...props} spec={false} />;
}

function Asked({ decision, plan, places, note, actions, onDone, spec }: BodyProps & { spec: boolean }) {
  const { t } = useT("pilot");
  const studio = places(decision).studio;
  return (
    <DecisionSlotContext.Provider
      value={{ actions, spec, openLabel: studio ? t(($) => $.desk.open_in, { studio: studio.name }) : undefined }}
    >
      <DecisionBody decision={decision} plan={plan} note={note} onDone={onDone} />
    </DecisionSlotContext.Provider>
  );
}

function WithView(props: BodyProps & { issue: Issue }) {
  const { decision, issue, lookedAt, onLook } = props;
  const [sheet, setSheet] = useState(false);
  const { kind } = useStepViewKind(issue, false);
  // Approving and deciding read the task's text, which its document shows.
  const spec = kind === "document" && (decision.kind === "approve" || decision.kind === "decide");
  return (
    <>
      <div className="flex max-h-1/2 shrink-0 flex-col gap-3 overflow-y-auto px-5.5 py-3 empty:hidden">
        <Asked {...props} spec={spec} />
      </div>
      <TaskCentre
        issueId={issue.id}
        lookedAt={lookedAt}
        onLook={onLook}
        sheet={sheet}
        onSheetChange={setSheet}
        actionsElsewhere
        className="h-auto min-h-0 flex-1"
      />
    </>
  );
}

export const DecisionView = { Header, Steps, Body };
