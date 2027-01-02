"use client";

/** What waits, one line each: where it is, what it is, and what is asked. */

import { useMemo, type MutableRefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import { useReducedMotion } from "@multica/core/appearance";
import { gatheringBranch } from "@multica/core/delivery/roads";
import { useWorkspaceId } from "@multica/core/hooks";
import { projectResourcesOptions } from "@multica/core/projects";
import { withoutStart } from "@multica/core/projects/plan";
import { ActorAvatar } from "../../common/actor-avatar";
import { cn } from "@multica/ui/lib/utils";
import { Bell } from "@multica/ui/icons";
import { useT } from "../../i18n";
import { useQuestionTitle } from "../../projects/components/plan/pilot-list";
import { PERSON_STEPS, type Decision } from "../../projects/components/plan/pilot-model";
import { useAgentName } from "../../projects/components/plan/plan-text";
import type { Plan } from "../../projects/components/plan/use-plan";
import { useMergeWords } from "../../review-queue/merge-words";
import { studioColor } from "../pipeline/look";
import { useRowList } from "../row-list";
import { Slide } from "../slide";
import { StepMark } from "../task-frame/step-mark";
import type { DecisionPlace } from "./use-decision-places";

const ROW = 80;

export function DecisionList({
  decisions,
  places,
  plan,
  selected,
  focus,
  onSelect,
}: {
  decisions: readonly Decision[];
  places: (decision: Decision) => DecisionPlace;
  plan: Plan;
  selected: string | null;
  /** Set by the keys: the focus follows the row they moved to. */
  focus: MutableRefObject<boolean>;
  onSelect: (key: string) => void;
}) {
  const still = useReducedMotion();
  const keys = useMemo(() => decisions.map(({ key }) => key), [decisions]);
  const { scroller, list } = useRowList({ keys, height: ROW, selected, focus });

  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
      <Slide order={keys.join()} scroller={() => scroller.current} still={still}>
        <ul className="relative" style={{ height: list.getTotalSize() }}>
          {list.getVirtualItems().map((item) => {
            const decision = decisions[item.index]!;
            return (
              <li
                key={item.key}
                data-slide={decision.key}
                className="absolute inset-x-0 top-0 px-2"
                style={{ height: ROW, transform: `translateY(${item.start}px)` }}
              >
                <Entry
                  decision={decision}
                  place={places(decision)}
                  plan={plan}
                  active={decision.key === selected}
                  onSelect={() => onSelect(decision.key)}
                />
              </li>
            );
          })}
        </ul>
      </Slide>
    </div>
  );
}

/** What is asked, in a line. */
function useAsked(decision: Decision, plan: Plan): string {
  const { t } = useT("pilot");
  const agentName = useAgentName();
  const question = useQuestionTitle(decision);
  const issue = decision.kind === "review" ? decision.card?.issue : undefined;
  const pull = issue && plan.pullsByIssue[issue.id]?.find((p) => p.state === "open" || p.state === "draft");
  const { data: resources } = useQuery({ ...projectResourcesOptions(useWorkspaceId(), issue?.project_id ?? ""), enabled: !!pull && !!issue.project_id });
  const merge = useMergeWords(pull && issue, pull && resources && gatheringBranch(resources, `${pull.repo_owner}/${pull.repo_name}`));
  switch (decision.kind) {
    case "answer":
      return question ?? t(($) => $.asks.answer, { agent: agentName(decision.agentId ?? "") });
    case "review":
      return pull ? (merge.question ?? t(($) => $.desk.line.review_pull, { number: pull.number })) : t(($) => $.desk.line.review);
    case "notice":
      return decision.notice?.title ?? t(($) => $.kind.notice);
    case "chat":
      return t(($) => $.asks.chat, { agent: agentName(decision.agentId ?? "") });
    default:
      return t(($) => $.desk.line[decision.kind as Exclude<typeof decision.kind, "answer" | "review" | "notice" | "chat">]);
  }
}

function Entry({
  decision,
  place,
  plan,
  active,
  onSelect,
}: {
  decision: Decision;
  place: DecisionPlace;
  plan: Plan;
  active: boolean;
  onSelect: () => void;
}) {
  const { t } = useT("pilot");
  const asked = useAsked(decision, plan);
  const issue = decision.card?.issue;
  const project = plan.projects.find((p) => p.id === issue?.project_id);
  const title = issue
    ? withoutStart(issue.title, project?.title)
    : (decision.session?.title.trim() || decision.notice?.title || t(($) => $.kind[decision.kind]));
  // A step of the person's is said by its own name.
  const what = place.step && PERSON_STEPS.has(decision.kind) ? place.step.name : t(($) => $.kind[decision.kind]);
  const where = [place.studio?.name, place.project].filter(Boolean).join(" · ");

  return (
    <button
      type="button"
      data-row-key={decision.key}
      aria-current={active || undefined}
      tabIndex={active ? 0 : -1}
      onClick={onSelect}
      style={studioColor(place.studio?.color)}
      className={cn(
        "flex h-full w-full flex-col justify-center gap-0.5 rounded-lg px-2.5 text-left outline-none focus-visible:inset-ring-2 focus-visible:inset-ring-ring",
        active ? "bg-surface-selected" : "hover:bg-surface-hover",
      )}
    >
      <span className="flex min-w-0 items-center gap-1.5 text-caption text-muted-foreground">
        {place.step ? (
          <StepMark statusKey={place.step.key} category={place.step.category} icon={place.step.icon} className="size-3 shrink-0 text-(--studio)" />
        ) : decision.agentId ? (
          <ActorAvatar actorType="agent" actorId={decision.agentId} size="xs" profileLink={false} />
        ) : (
          <Bell aria-hidden className="size-3 shrink-0" />
        )}
        <span className="min-w-0 truncate">{what}</span>
        {where && <span className="ml-auto max-w-[45%] shrink-0 truncate pl-2">{where}</span>}
      </span>
      <span className="truncate text-label font-medium text-foreground" title={title}>
        {title}
      </span>
      <span className="truncate text-caption text-muted-foreground">
        {decision.batch ? `${asked} · ${t(($) => $.desk.batch, { count: decision.batch!.length + 1 })}` : asked}
      </span>
    </button>
  );
}
