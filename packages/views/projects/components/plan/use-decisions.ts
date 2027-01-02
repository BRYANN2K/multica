"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@multica/core/auth";
import { chatSessionsOptions } from "@multica/core/chat/queries";
import { issueCardFactsOptions } from "@multica/core/factory/card-facts";
import { inboxListOptions } from "@multica/core/inbox/queries";
import { forYou } from "@multica/core/projects/plan";
import type { ReadingNote } from "@multica/core/projects/reading-order";
import { isTrainLive } from "@multica/core/projects/train";
import type { PlanCard } from "@multica/core/projects/plan";
import { useReviewQueue } from "../../../review-queue/use-review-queue";
import { usePlanHost } from "./plan-host";
import { batchDecisions, buildDecisions, decisionProject, isHoldNotice, type Decision } from "./pilot-model";
import { useTrainRuns } from "./train";
import { useReadingOrder } from "./use-reading-order";
import type { Plan } from "./use-plan";

export interface Decisions {
  list: Decision[];
  notes: ReadonlyMap<PlanCard, ReadingNote>;
  /** What the person just dealt with leaves at once. */
  markDone: (decision: Decision) => void;
  plan: Plan;
  loading: boolean;
  /** The list is complete, so its length says something. */
  counted: boolean;
}

/** What waits for the person, without what they just did. */
export function useDecisions(wsId: string, enabled = true, quiet = false): Decisions {
  const queue = useReviewQueue(wsId, enabled, quiet);
  const { plan } = queue;
  const { train } = usePlanHost();
  const runs = useTrainRuns(train);
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const { data: inbox } = useQuery({ ...inboxListOptions(wsId), enabled });
  const chats = useQuery({ ...chatSessionsOptions(wsId), enabled });
  const asked = useMemo(() => forYou(plan.cards), [plan.cards]);
  // The order does not change a number: a number in a corner reads no file.
  const { items, notes } = useReadingOrder(asked, plan, !quiet);
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  // A hold notice outlives its hold: ask which tasks are still held.
  const heldIds = useMemo(() => (inbox ?? []).filter((item) => !item.archived && isHoldNotice(item)).flatMap((item) => item.issue_id ?? []), [inbox]);
  const facts = useQuery({ ...issueCardFactsOptions(wsId, heldIds), enabled: enabled && heldIds.length > 0 });
  // Only an answer about these very tasks says one was let go.
  const holds = facts.isPlaceholderData || !facts.data?.supported ? null : facts.data.byId;
  const list = useMemo(() => {
    // What is on a train that runs waits for nobody.
    const onTrain = new Set(runs.filter(isTrainLive).flatMap((run) => run.cars.map((car) => `${run.repo}#${car.number}`)));
    const leads = new Map(plan.projects.map((p) => [p.id, p.lead_type === "member" ? p.lead_id : null]));
    const all = buildDecisions({
      asked: items,
      cards: plan.cards,
      tasksByIssue: plan.tasksByIssue,
      pulls: [...queue.waiting, ...queue.soon],
      inbox: inbox ?? [],
      userId,
      leadOf: (projectId) => leads.get(projectId) ?? null,
      failures: plan.failures,
      isParked: plan.isParked,
      chats: chats.data,
    }).filter(
      (decision) =>
        !done.has(decision.key) &&
        !(decision.kind === "held" && holds && !holds.get(decision.issueId!)?.hold) &&
        !(decision.kind === "review" && plan.pullsByIssue[decision.issueId!]?.some((p) => onTrain.has(`${p.repo_owner}/${p.repo_name}#${p.number}`))),
    );
    // Counted once for the dock, the home and the list alike.
    return batchDecisions(all, plan.pullsByIssue);
  }, [items, plan.cards, plan.tasksByIssue, plan.failures, plan.isParked, plan.projects, plan.pullsByIssue, queue.waiting, queue.soon, inbox, chats.data, userId, done, runs, holds]);
  const asking = enabled && chats.isPending && !chats.isError;
  return {
    list,
    notes,
    markDone: (decision) =>
      setDone((old) => {
        const next = new Set(old).add(decision.key);
        for (const card of decision.batch ?? []) next.add(`${card.issue.id}:${decision.kind}`);
        return next;
      }),
    plan,
    loading: plan.loading || asking,
    counted: enabled && !queue.loading && !queue.failed && !asking,
  };
}

/** How many decisions wait: the same list as Pilot, so one number everywhere. */
export function useDecisionCount(wsId: string, enabled: boolean): number | undefined {
  const { list, counted } = useDecisions(wsId, enabled, true);
  return counted ? list.length : undefined;
}

/** The same list, counted per project. Tasks without a project are under "". */
export function useDecisionsByProject(wsId: string, enabled: boolean): ReadonlyMap<string, number> | undefined {
  const { list, counted } = useDecisions(wsId, enabled, true);
  return useMemo(() => {
    if (!counted) return undefined;
    const map = new Map<string, number>();
    for (const decision of list) {
      const id = decisionProject(decision) ?? "";
      map.set(id, (map.get(id) ?? 0) + 1);
    }
    return map;
  }, [list, counted]);
}
