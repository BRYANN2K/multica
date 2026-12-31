"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useQueries } from "@tanstack/react-query";
import { CARD_FACTS_MAX_IDS, issueCardFactsOptions, type IssueCardFacts } from "@multica/core/factory/card-facts";
import { useWorkspaceId } from "@multica/core/hooks";
import { useWindowStore } from "@multica/core/window";
import type { PlanCard } from "@multica/core/projects/plan";
import { trainCandidates, type TrainCandidates } from "@multica/core/projects/train";
import { usePlan, type Plan } from "../../../projects/components/plan/use-plan";

interface WindowBoard {
  plan: Plan;
  cardById: ReadonlyMap<string, PlanCard>;
  /** The open pull requests as the train sees them, to merge one from its card. */
  candidates: readonly TrainCandidates[];
  /** What the server keeps about each card; empty on a server without it. */
  factsById: ReadonlyMap<string, IssueCardFacts>;
}

const Context = createContext<WindowBoard | null>(null);

/** Null when the full-window layout is off: everything below looks as before. */
export const useWindowBoard = () => useContext(Context);

const mergeFacts = (results: readonly { data?: { byId: ReadonlyMap<string, IssueCardFacts> } }[]) =>
  new Map(results.flatMap((result) => [...(result.data?.byId ?? [])]));

/** One request per block of cards, never one per card. */
function useCardFacts(wsId: string, plan: Plan) {
  const ids = plan.cards.map((card) => card.issue.id).sort();
  const blocks = Array.from({ length: Math.ceil(ids.length / CARD_FACTS_MAX_IDS) }, (_, at) =>
    ids.slice(at * CARD_FACTS_MAX_IDS, (at + 1) * CARD_FACTS_MAX_IDS),
  );
  return useQueries({ queries: blocks.map((block) => issueCardFactsOptions(wsId, block)), combine: mergeFacts });
}

function Provider({ children }: { children: ReactNode }) {
  const wsId = useWorkspaceId();
  const plan = usePlan(wsId);
  const factsById = useCardFacts(wsId, plan);
  const cardById = useMemo(() => new Map(plan.cards.map((card) => [card.issue.id, card])), [plan.cards]);
  const { cards, pullsByIssue, workflowOf } = plan;
  const candidates = useMemo(() => trainCandidates(cards, pullsByIssue, workflowOf), [cards, pullsByIssue, workflowOf]);
  const value = useMemo(() => ({ plan, cardById, candidates, factsById }), [plan, cardById, candidates, factsById]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** Reads once, for a whole surface, what its cards and header say about the work. */
export function WindowBoardProvider({ children }: { children: ReactNode }) {
  const enabled = useWindowStore((s) => s.enabled);
  return enabled ? <Provider>{children}</Provider> : children;
}
