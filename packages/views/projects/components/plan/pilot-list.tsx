"use client";

// The left column of Pilot: what waits, stopped agents first, then what runs
// without the person. Only the rows in view are drawn, so hundreds stay fluid.

import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useQuery } from "@tanstack/react-query";
import { issueTimelineOptions } from "@multica/core/issues/queries";
import { withoutStart, type PlanCard } from "@multica/core/projects/plan";
import { useActorName } from "@multica/core/workspace/hooks";
import { CircleUser, MessageSquare } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../../../common/actor-avatar";
import { useT, useTimeAgo } from "../../../i18n";
import { commentQuestion, isOpenQuestion } from "../../../issues/components/agent-question-card";
import type { Decision } from "./pilot-model";

export type PilotRow =
  | { kind: "head"; key: "stopped" | "open" | "running" }
  | { kind: "decision"; key: string; decision: Decision }
  | { kind: "running"; key: string; card: PlanCard; agentId: string | null }
  | { kind: "words"; key: "words"; agentId: string };

export function pilotRows(
  list: readonly Decision[],
  running: readonly { card: PlanCard; agentId: string | null }[],
  mainAgentId: string | null,
): PilotRow[] {
  const group = (key: "stopped" | "open", items: readonly Decision[]): PilotRow[] =>
    items.length === 0 ? [] : [{ kind: "head", key }, ...items.map((decision) => ({ kind: "decision" as const, key: decision.key, decision }))];
  return [
    ...group("stopped", list.filter((d) => d.stopped)),
    ...group("open", list.filter((d) => !d.stopped)),
    ...(running.length > 0 ? [{ kind: "head" as const, key: "running" as const }] : []),
    ...running.map(({ card, agentId }) => ({ kind: "running" as const, key: `running:${card.issue.id}`, card, agentId })),
    ...(mainAgentId ? [{ kind: "words" as const, key: "words" as const, agentId: mainAgentId }] : []),
  ];
}

export function PilotList({
  rows,
  selected,
  onSelect,
  projectTitleOf,
}: {
  rows: readonly PilotRow[];
  selected: string | null;
  onSelect: (key: string) => void;
  projectTitleOf: (card: PlanCard) => string | undefined;
}) {
  const { t } = useT("pilot");
  const scroller = useRef<HTMLDivElement>(null);
  const list = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => (rows[i]!.kind === "head" ? 34 : 60),
    getItemKey: (i) => rows[i]!.key,
    overscan: 6,
    initialRect: { width: 360, height: 800 },
  });
  const at = useMemo(() => rows.findIndex((row) => row.key === selected), [rows, selected]);
  useEffect(() => {
    if (at >= 0) list.scrollToIndex(at, { align: "auto" });
  }, [at, list]);

  return (
    <nav aria-label={t(($) => $.list.label)} ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-2.5 pt-1 pb-3">
      <div className="relative w-full" style={{ height: list.getTotalSize() }}>
        {list.getVirtualItems().map((item) => {
          const row = rows[item.index]!;
          return (
            <div
              key={item.key}
              data-index={item.index}
              className="absolute inset-x-0 top-0"
              style={{ height: item.size, transform: `translateY(${item.start}px)` }}
            >
              {row.kind === "head" ? (
                <h2 className={cn("flex h-full items-end px-2 pb-1.5 text-caption text-muted-foreground", item.index === 0 && "items-center pb-0")}>
                  {t(($) => $.group[row.key])}
                </h2>
              ) : row.kind === "decision" ? (
                <DecisionEntry
                  decision={row.decision}
                  projectTitle={row.decision.card ? projectTitleOf(row.decision.card) : undefined}
                  active={row.key === selected}
                  onSelect={() => onSelect(row.key)}
                />
              ) : row.kind === "running" ? (
                <RunningEntry
                  card={row.card}
                  agentId={row.agentId}
                  projectTitle={projectTitleOf(row.card)}
                  active={row.key === selected}
                  onSelect={() => onSelect(row.key)}
                />
              ) : (
                <WordsEntry agentId={row.agentId} active={row.key === selected} onSelect={() => onSelect(row.key)} />
              )}
            </div>
          );
        })}
      </div>
    </nav>
  );
}

function Entry({
  active,
  onSelect,
  avatar,
  title,
  detail,
  age,
}: {
  active: boolean;
  onSelect: () => void;
  avatar: ReactNode;
  title: string;
  detail: string;
  age?: number;
}) {
  const timeAgo = useTimeAgo();
  return (
    <button
      type="button"
      data-pilot-row
      aria-current={active}
      title={[title, detail].join("\n")}
      onClick={onSelect}
      className={cn(
        "flex h-[58px] w-full items-center gap-3 rounded-lg px-2.5 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        active && "bg-muted hover:bg-muted",
      )}
    >
      {avatar}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-body font-medium">{title}</span>
          {age ? <span className="shrink-0 text-micro text-faint-foreground tabular-nums">{timeAgo(new Date(age).toISOString())}</span> : null}
        </span>
        <span className="block truncate text-caption text-muted-foreground">{detail}</span>
      </span>
    </button>
  );
}

const Face = ({ agentId, stopped }: { agentId: string | null; stopped?: boolean }) => (
  <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-full", stopped && "ring-2 ring-warning")}>
    {agentId ? (
      <ActorAvatar actorType="agent" actorId={agentId} size="lg" profileLink={false} />
    ) : (
      <span aria-hidden className="flex size-8 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <CircleUser className="size-4" />
      </span>
    )}
  </span>
);

/** The question as the agent titled it, read from the task it waits on. */
export function useQuestionTitle(decision: Decision): string | null {
  const { data } = useQuery({
    ...issueTimelineOptions(decision.issueId ?? ""),
    enabled: decision.kind === "answer" && !!decision.issueId,
  });
  if (decision.kind !== "answer") return null;
  const entry = data?.findLast(isOpenQuestion);
  const question = entry ? commentQuestion(entry) : null;
  return question?.questions[0]?.title ?? null;
}

function DecisionEntry({
  decision,
  projectTitle,
  active,
  onSelect,
}: {
  decision: Decision;
  projectTitle: string | undefined;
  active: boolean;
  onSelect: () => void;
}) {
  const { t } = useT("pilot");
  const question = useQuestionTitle(decision);
  const issue = decision.card?.issue;
  const name = issue ? withoutStart(issue.title, projectTitle) : (decision.notice?.title ?? "");
  const what = t(($) => $.kind[decision.kind]);
  return (
    <Entry
      active={active}
      onSelect={onSelect}
      avatar={<Face agentId={decision.agentId} stopped={decision.stopped} />}
      title={question ?? name}
      detail={[question ? name : what, projectTitle].filter(Boolean).join(", ")}
      age={decision.since}
    />
  );
}

function RunningEntry({
  card,
  agentId,
  projectTitle,
  active,
  onSelect,
}: {
  card: PlanCard;
  agentId: string | null;
  projectTitle: string | undefined;
  active: boolean;
  onSelect: () => void;
}) {
  const { t } = useT("pilot");
  const { getAgentName } = useActorName();
  return (
    <Entry
      active={active}
      onSelect={onSelect}
      avatar={<Face agentId={agentId} />}
      title={withoutStart(card.issue.title, projectTitle)}
      detail={agentId ? t(($) => $.running.row, { agent: getAgentName(agentId) }) : t(($) => $.running.someone)}
    />
  );
}

function WordsEntry({ agentId, active, onSelect }: { agentId: string; active: boolean; onSelect: () => void }) {
  const { t } = useT("pilot");
  const { getAgentName } = useActorName();
  return (
    <Entry
      active={active}
      onSelect={onSelect}
      avatar={
        <span aria-hidden className="flex size-9 shrink-0 items-center justify-center text-muted-foreground">
          <MessageSquare className="size-4" />
        </span>
      }
      title={t(($) => $.words.placeholder, { agent: getAgentName(agentId) })}
      detail={t(($) => $.words.title, { agent: getAgentName(agentId) })}
    />
  );
}
