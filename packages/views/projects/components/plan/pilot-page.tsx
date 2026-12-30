"use client";

import { useMemo, type ReactNode } from "react";
import { useWorkspacePresenceMap } from "@multica/core/agents";
import { useWorkspaceId } from "@multica/core/hooks";
import { useWorkspacePaths } from "@multica/core/paths";
import type { PlanCard } from "@multica/core/projects/plan";
import { Button } from "@multica/ui/components/ui/button";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { useT } from "../../../i18n";
import { IssuePeekHost } from "../../../issues/components/issue-peek";
import { AppLink } from "../../../navigation";
import { useMainAgent, useProjectPlace } from "../../../window/use-main-agent";
import { PilotDeck, useDeck } from "./pilot-deck";
import { PilotRidges } from "./pilot-ridges";
import { PilotScroll } from "./pilot-scroll";
import { PilotWords } from "./pilot-words";
import { useListText } from "./plan-text";
import { usePlan } from "./use-plan";

/** The plan as the window shows it: what waits for me, one decision at a time, and the agents' day. */
export function PilotPage() {
  // The page and the box under it share one column.
  return (
    <div className="flex min-h-0 flex-1 flex-col [--chat-column-max:48rem]">
      <IssuePeekHost>
        <Pilot />
      </IssuePeekHost>
    </div>
  );
}

function Pilot() {
  const { t } = useT("pilot");
  const { t: tPlan } = useT("plan");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const list = useListText();
  const plan = usePlan(wsId);
  const deck = useDeck(plan);
  const { available, main, sessions } = useMainAgent(wsId, useProjectPlace());
  const { byAgent } = useWorkspacePresenceMap(wsId);
  const titles = useMemo(() => new Map(plan.projects.map((p) => [p.id, p.title])), [plan.projects]);
  // The one spoken to first, then those at work, so the first rows are the ones that matter.
  const agents = useMemo(() => {
    const rank = (id: string) => (id === main?.id ? 0 : byAgent.get(id)?.workload === "working" ? 1 : 2);
    return [...available].sort((a, b) => rank(a.id) - rank(b.id));
  }, [available, main, byAgent]);

  const read = !plan.loading && !plan.failed;
  const content: ReactNode = (
    <>
      <header className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h1 className="mr-auto text-display-sm font-semibold text-balance text-foreground">
          {!read ? t(($) => $.title) : deck.list.length === 0 ? t(($) => $.page.nothing) : t(($) => $.page.waiting, { count: deck.list.length })}
        </h1>
        <span className="flex items-baseline gap-2">
          <span className="text-caption text-faint-foreground">{t(($) => $.page.today)}</span>
          <Button size="sm" variant="ghost" className="text-muted-foreground" render={<AppLink href={`${paths.inbox()}?plan=all`} />} nativeButton={false}>
            {t(($) => $.page.all)}
          </Button>
        </span>
      </header>
      {plan.missing.length > 0 && (
        <p role="alert" className="text-caption text-warning">
          {tPlan(($) => $.missing, { parts: list(plan.missing.map((part) => tPlan(($) => $.part[part]))) })}
        </p>
      )}
      <PilotRidges wsId={wsId} agents={agents} cards={plan.cards} now={plan.now} />
      {plan.failed ? (
        <div role="alert" className="flex items-center gap-3 text-body text-muted-foreground">
          {tPlan(($) => $.load_failed)}
          <Button size="sm" variant="outline" onClick={plan.retry}>
            {tPlan(($) => $.retry)}
          </Button>
        </div>
      ) : plan.loading ? (
        <Skeleton className="h-40 w-full rounded-xl" />
      ) : (
        <PilotDeck plan={plan} deck={deck} projectTitleOf={(card: PlanCard) => (card.issue.project_id ? titles.get(card.issue.project_id) : undefined)} />
      )}
    </>
  );

  return main ? (
    <PilotWords key={main.id} wsId={wsId} agent={main} sessions={sessions}>
      {content}
    </PilotWords>
  ) : (
    <PilotScroll>{content}</PilotScroll>
  );
}
