"use client";

import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ChevronRight } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { cn } from "@multica/ui/lib/utils";
import { useActorName } from "@multica/core/workspace/hooks";
import { planSections, withoutStart, type PlanCard, type PlanDone, type PlanSection } from "@multica/core/projects/plan";
import { useT } from "../../../i18n";
import { CardLink, LINKED_ROW, OVER_ROW_LINK, ROW_LINK } from "./card-link";
import { useAskForSpec } from "./plan-actions";
import { useClock, useListText, useWaitText } from "./plan-text";
import type { Plan } from "./use-plan";

/** Finished cards of a group shown as rows; more than that fold into one line. */
const DONE_ROWS = 2;

/** Shown in "For you" or "Nobody on it". */
const isOnTop = (card: PlanCard) => card.group === "you" || card.group === "nobody";

/** The cards of a project, in the order they can be done. */
export function PlanRows({ cards, plan, projectTitle }: { cards: readonly PlanCard[]; plan: Plan; projectTitle?: string }) {
  const { t } = useT("plan");
  const { sections, alone: linkedToNone, noSpec } = planSections(cards, projectTitle);
  // Those are at the top of the page already, with their button.
  const alone = linkedToNone.filter((card) => !isOnTop(card));
  return (
    <div className="divide-y">
      {sections.map((section) => (
        <SectionRows key={section.key} section={section} plan={plan} projectTitle={projectTitle} />
      ))}
      {alone.length > 0 && (
        <Group title={t(($) => $.plan.alone)} hint={t(($) => $.plan.alone_hint)}>
          {alone.map((card) => <PlanRow key={card.issue.id} card={card} plan={plan} title={withoutStart(card.issue.title, projectTitle)} />)}
        </Group>
      )}
      {noSpec.length > 0 && (
        <Group title={t(($) => $.plan.no_spec)}>
          {noSpec.map((card) => <PlanRow key={card.issue.id} card={card} plan={plan} title={withoutStart(card.issue.title, projectTitle)} />)}
        </Group>
      )}
    </div>
  );
}

function Group({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="py-2">
      <h3 className="px-4 py-1 text-body font-semibold">
        {title}
        {hint ? <span className="ml-2 font-normal text-muted-foreground">{hint}</span> : null}
      </h3>
      <ul>{children}</ul>
    </section>
  );
}

function SectionRows({ section, plan, projectTitle }: { section: PlanSection; plan: Plan; projectTitle?: string }) {
  const { t } = useT("plan");
  const list = useListText();
  const [showDone, setShowDone] = useState(section.done.length <= DONE_ROWS);
  const { cards, done, loop } = section;
  const start = section.title;
  const hint =
    loop.length > 0 ? (
      <span className="text-destructive">{t(($) => $.plan.loop, { cards: list(loop) })}</span>
    ) : done.length > 0 ? (
      t(($) => $.plan.done_count, { done: done.length, total: done.length + cards.length })
    ) : null;
  return (
    <Group title={withoutStart(start, projectTitle)} hint={hint}>
      {done.length > DONE_ROWS && (
        <li>
          <button
            type="button"
            aria-expanded={showDone}
            onClick={() => setShowDone(!showDone)}
            className="flex w-full items-center gap-2 px-4 py-1.5 text-left text-body text-muted-foreground outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <ChevronRight aria-hidden className={cn("size-3.5 transition-transform motion-reduce:transition-none", showDone && "rotate-90")} />
            {t(($) => $.plan.finished, { count: done.length })}
          </button>
        </li>
      )}
      {showDone && done.map((d) => <DoneRow key={d.id} card={d} title={withoutStart(withoutStart(d.title, start), projectTitle)} />)}
      {cards.map((card, i) => (
        <PlanRow key={card.issue.id} card={card} plan={plan} title={withoutStart(withoutStart(card.issue.title, start), projectTitle)} chained={i < cards.length - 1} />
      ))}
    </Group>
  );
}

const ROW =
  "grid grid-cols-[1rem_4rem_minmax(0,1fr)] items-center gap-x-3 px-4 py-2 text-body @min-[600px]/plan:grid-cols-[1rem_4rem_minmax(0,1fr)_13rem]";
const STATE = "col-start-3 min-w-0 @min-[600px]/plan:col-start-4";
/** The line down to the next card of the group. */
const CHAIN = "before:absolute before:top-1/2 before:left-[calc(1.5rem-1px)] before:h-full before:border-l-2 before:content-['']";

function DoneRow({ card, title }: { card: PlanDone; title: string }) {
  const { t } = useT("plan");
  return (
    <li className={cn(ROW, LINKED_ROW, CHAIN, "before:border-success")} data-peek-target={card.id}>
      <span aria-hidden className="z-1 size-3 justify-self-center rounded-full bg-success" />
      <span className="tabular-nums text-muted-foreground">{card.identifier}</span>
      <CardLink card={card} className={cn("min-w-0 @min-[600px]/plan:truncate", ROW_LINK)}>{title}</CardLink>
      <span className={cn(STATE, "text-success")}>{t(($) => $.row.done)}</span>
    </li>
  );
}

const DOT: Record<PlanCard["group"], string> = {
  running: "border-info bg-info shadow-[inset_0_0_0_2px_var(--card)]",
  you: "border-warning bg-card",
  nobody: "border-warning bg-warning",
  blocked: "border-faint-foreground bg-card",
  no_spec: "border-faint-foreground bg-card",
  queued: "border-faint-foreground bg-card",
};

function PlanRow({ card, plan, title, chained = false }: { card: PlanCard; plan: Plan; title: string; chained?: boolean }) {
  return (
    <li className={cn(ROW, LINKED_ROW, chained && [CHAIN, "before:border-dashed before:border-border"])} data-plan-row={card.group} data-peek-target={card.issue.id}>
      <span aria-hidden className={cn("z-1 size-3 justify-self-center rounded-full border-2", DOT[card.group])} />
      <span className="tabular-nums text-muted-foreground">{card.issue.identifier}</span>
      <CardLink card={card.issue} className={cn("min-w-0 @min-[600px]/plan:truncate", ROW_LINK)}>{title}</CardLink>
      <span className={cn(STATE, OVER_ROW_LINK)}>
        <RowState card={card} plan={plan} />
      </span>
    </li>
  );
}

function RowState({ card, plan }: { card: PlanCard; plan: Plan }) {
  const { t } = useT("plan");
  const clock = useClock();
  const list = useListText();
  const waitText = useWaitText();
  const { getAgentName, getMemberName } = useActorName();
  const { owner } = card;
  if (card.group === "you") return <span className="text-warning">{t(($) => $.row.you)}</span>;
  if (card.group === "nobody") return <span className="text-warning">{t(($) => $.nobody.title)}</span>;
  switch (owner.kind) {
    case "agent":
      return owner.started ? (
        <span className="text-info">{t(($) => $.row.running, { agent: getAgentName(owner.agentId), time: clock(owner.since) })}</span>
      ) : (
        <span className="text-muted-foreground">{t(($) => $.row.starting, { agent: getAgentName(owner.agentId) })}</span>
      );
    case "waits":
      return (
        <span className="text-muted-foreground">
          {owner.blockers.length > 0
            ? t(($) => $.row.after, { cards: list(owner.blockers.map((b) => b.identifier)) })
            : owner.wait
              ? waitText(owner.wait)
              : t(($) => $.row.held)}
        </span>
      );
    case "person":
      return <span className="text-muted-foreground">{t(($) => $.row.person, { name: getMemberName(owner.memberId) })}</span>;
    case "backlog":
      return <AskSpec card={card} plan={plan} />;
    case "unknown":
      return <span className="text-muted-foreground">{t(($) => $.row.unknown)}</span>;
    case "nobody":
      return <span className="text-muted-foreground">{t(($) => $.row.no_run)}</span>;
  }
}

function AskSpec({ card, plan }: { card: PlanCard; plan: Plan }) {
  const { t } = useT("plan");
  const { getAgentName } = useActorName();
  const ask = useAskForSpec();
  const entry = plan.entryOf(card.issue);
  const writer = entry?.handler;
  if (!entry || writer?.type !== "agent" || !writer.id) return <span className="text-muted-foreground">{t(($) => $.row.backlog)}</span>;
  const agent = getAgentName(writer.id);
  // Shown at once, and taken back if the server says no.
  if (ask.isPending || ask.isSuccess) return <span className="text-info">{t(($) => $.row.spec_asked, { agent })}</span>;
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() =>
        ask.mutate(
          { issueId: card.issue.id, status: entry.status_key },
          {
            onError: (error) =>
              toast.error(t(($) => $.row.ask_failed, { card: card.issue.identifier }), {
                description: error instanceof Error ? error.message : undefined,
              }),
          },
        )
      }
    >
      {t(($) => $.row.ask_spec, { agent })}
    </Button>
  );
}
