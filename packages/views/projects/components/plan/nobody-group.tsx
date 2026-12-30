"use client";

import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@multica/ui/components/ui/button";
import { useWorkspaceId } from "@multica/core/hooks";
import { withoutStart, type PlanCard } from "@multica/core/projects/plan";
import { runtimeListOptions } from "@multica/core/runtimes/queries";
import type { Issue } from "@multica/core/types";
import { agentListOptions } from "@multica/core/workspace/queries";
import { useT, useTimeAgo } from "../../../i18n";
import { splitRuntimeName } from "../../../runtimes/components/runtime-machines";
import { runtimeDisplayName } from "@multica/core/runtimes";
import { cn } from "@multica/ui/lib/utils";
import { CardLink, LINKED_ROW, OVER_ROW_LINK, ROW_LINK } from "./card-link";
import { useStartAgent } from "./plan-actions";
import { useFirstRows } from "./show-more";
import type { Plan } from "./use-plan";

/** Open cards no one has, first on the page, with one button that starts the agent of the step. */
export function NobodyGroup({ cards, plan, projectTitleOf }: { cards: readonly PlanCard[]; plan: Plan; projectTitleOf: (issue: Issue) => string | undefined }) {
  const { t } = useT("plan");
  const { shown, button } = useFirstRows(cards);
  if (cards.length === 0) return null;
  return (
    <section data-plan-group="nobody" tabIndex={-1} aria-label={t(($) => $.nobody.title)} className="outline-none scroll-mt-4 overflow-hidden rounded-lg border border-warning/40 bg-card">
      <h2 className="flex items-baseline gap-2 border-b px-4 py-3 text-body font-semibold text-warning">
        {t(($) => $.nobody.title)}
        <span className="text-caption font-normal tabular-nums">{cards.length}</span>
      </h2>
      <ul className="divide-y">
        {shown.map((card) => (
          <NobodyRow key={card.issue.id} card={card} plan={plan} title={withoutStart(card.issue.title, projectTitleOf(card.issue))} />
        ))}
      </ul>
      {button}
    </section>
  );
}

function NobodyRow({ card, plan, title }: { card: PlanCard; plan: Plan; title: string }) {
  const { t } = useT("plan");
  const wsId = useWorkspaceId();
  const timeAgo = useTimeAgo();
  const start = useStartAgent();
  const { data: agents } = useQuery(agentListOptions(wsId));
  const { data: runtimes } = useQuery(runtimeListOptions(wsId));
  const { owner, issue } = card;
  if (owner.kind !== "nobody") return null;

  const agent = agents?.find((a) => a.id === owner.agentId);
  const runtime = agent && runtimes?.find((r) => r.id === agent.runtime_id);
  const last = plan.tasksByIssue.get(issue.id)?.find((task) => task.completed_at);
  const lastName = last && agents?.find((a) => a.id === last.agent_id)?.name;
  const since = timeAgo(new Date(owner.since).toISOString());

  let action = null;
  if (agent && runtime?.status === "offline") {
    const name = runtimeDisplayName(runtime);
    action = (
      <span className="text-label text-muted-foreground">
        {t(($) => $.nobody.offline, { agent: agent.name, machine: splitRuntimeName(name).hostname ?? name })}
      </span>
    );
  } else if (agent) {
    action = (
      <Button
        size="sm"
        variant="outline"
        disabled={start.isPending || start.isSuccess}
        onClick={() =>
          start.mutate(
            { issue, agentId: agent.id },
            {
              onError: (error) =>
                toast.error(t(($) => $.nobody.start_failed, { agent: agent.name }), {
                  description: error instanceof Error ? error.message : undefined,
                }),
            },
          )
        }
      >
        {t(($) => $.nobody.start, { agent: agent.name })}
      </Button>
    );
  }

  return (
    <li data-peek-target={issue.id} className={cn("grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-3", LINKED_ROW)}>
      <div className="min-w-0">
        <p className="text-body">
          <CardLink card={issue} className={ROW_LINK}>
            <span className="tabular-nums text-muted-foreground">{issue.identifier}</span> <span className="font-medium">{title}</span>
          </CardLink>
        </p>
        <p className="mt-0.5 text-body text-muted-foreground">
          {last && lastName
            ? t(($) => (last.status === "failed" ? $.nobody.crashed : $.nobody.stopped), { agent: lastName, since })
            : t(($) => $.nobody.no_run, { since })}
        </p>
      </div>
      <span className={OVER_ROW_LINK}>{action}</span>
    </li>
  );
}
