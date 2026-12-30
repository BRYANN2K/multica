"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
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
}

const Context = createContext<WindowBoard | null>(null);

/** Null when the full-window layout is off: everything below looks as before. */
export const useWindowBoard = () => useContext(Context);

function Provider({ children }: { children: ReactNode }) {
  const plan = usePlan(useWorkspaceId());
  const cardById = useMemo(() => new Map(plan.cards.map((card) => [card.issue.id, card])), [plan.cards]);
  const { cards, pullsByIssue, workflowOf } = plan;
  const candidates = useMemo(() => trainCandidates(cards, pullsByIssue, workflowOf), [cards, pullsByIssue, workflowOf]);
  const value = useMemo(() => ({ plan, cardById, candidates }), [plan, cardById, candidates]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** Reads once, for a whole surface, what its cards and header say about the work. */
export function WindowBoardProvider({ children }: { children: ReactNode }) {
  const enabled = useWindowStore((s) => s.enabled);
  return enabled ? <Provider>{children}</Provider> : children;
}
