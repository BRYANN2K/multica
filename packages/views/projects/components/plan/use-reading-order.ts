import { useMemo } from "react";
import { keepPreviousData, useQueries, type UseQueryResult } from "@tanstack/react-query";
import type { OpenPullFiles } from "@multica/core/projects/open-pulls";
import type { PlanCard } from "@multica/core/projects/plan";
import { usePlanStore } from "@multica/core/projects/plan-store";
import { readingOrder, type ReadingNote, type WaitingRead } from "@multica/core/projects/reading-order";
import { usePlanHost } from "./plan-host";
import type { Plan } from "./use-plan";

const dataOf = (results: UseQueryResult<OpenPullFiles[]>[]) => results.map(({ data }) => data);

/**
 * Puts the pull requests that change the same files in order. The files are
 * read where the code is: without them, the cards keep their places.
 */
export function useReadingOrder(cards: readonly PlanCard[], { pullsByIssue }: Plan, ordering = true): { items: readonly PlanCard[]; notes: ReadonlyMap<PlanCard, ReadingNote> } {
  const { readOpenPulls } = usePlanHost();
  const every = usePlanStore((s) => s.settings.branchMinutes) * 60_000;
  const { pullOf, repos } = useMemo(() => {
    const byCard = new Map<PlanCard, WaitingRead>();
    const numbers = new Map<string, Set<number>>();
    for (const card of cards) {
      const pull = card.ask === "review" && pullsByIssue[card.issue.id]?.find((p) => p.state === "open" || p.state === "draft");
      if (!pull || pull.provider !== "github") continue;
      const repo = `${pull.repo_owner}/${pull.repo_name}`;
      byCard.set(card, { repo, number: pull.number });
      numbers.set(repo, (numbers.get(repo) ?? new Set()).add(pull.number));
    }
    return {
      pullOf: (card: PlanCard) => byCard.get(card) ?? null,
      // One alone has nothing to share.
      repos: [...numbers].filter(([, list]) => list.size > 1).map(([repo, list]) => ({ repo, numbers: [...list].sort((a, b) => a - b) })),
    };
  }, [cards, pullsByIssue]);
  const read = useQueries({
    queries: repos.map(({ repo, numbers }) => ({
      queryKey: ["plan", "open-pulls", repo, numbers],
      queryFn: () => readOpenPulls!(repo, numbers),
      enabled: ordering && !!readOpenPulls,
      staleTime: every,
      refetchInterval: every,
      placeholderData: keepPreviousData,
      networkMode: "always" as const,
    })),
    combine: dataOf,
  });
  return useMemo(() => readingOrder(cards, pullOf, new Map(repos.map(({ repo }, i) => [repo, read[i] ?? []]))), [cards, pullOf, repos, read]);
}
