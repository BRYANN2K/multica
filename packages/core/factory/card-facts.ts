import { keepPreviousData, queryOptions } from "@tanstack/react-query";
import { api } from "../api";
import { factoryKeys, retryServerErrors } from "./queries";

export type { IssueCardFacts, IssueHold } from "../api/factory-schemas";

/** The most cards one request asks about; the server refuses more. */
export const CARD_FACTS_MAX_IDS = 200;

/**
 * What a board or a list shows under each task, asked for all of them at once.
 * Pass the ids on screen; the order does not matter.
 */
export function issueCardFactsOptions(wsId: string, issueIds: readonly string[]) {
  const ids = [...new Set(issueIds)].sort().slice(0, CARD_FACTS_MAX_IDS);
  return queryOptions({
    queryKey: factoryKeys.cardFacts(wsId, ids),
    queryFn: async ({ signal }) => {
      const result = await api.getIssueCardFacts(wsId, ids, signal);
      return { supported: result.supported, byId: new Map(result.facts.map((f) => [f.issue_id, f])) };
    },
    enabled: ids.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    retry: retryServerErrors,
    // A Map does not survive structural sharing; keep the previous result only
    // when the request gives the same facts.
    structuralSharing: false,
  });
}
