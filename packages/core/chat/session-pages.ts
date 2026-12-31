import { infiniteQueryOptions, keepPreviousData } from "@tanstack/react-query";
import { api } from "../api";
import type { ChatSessionPage, ChatSessionPageFilters } from "../types/chat";
import { chatKeys } from "./queries";

/** Discussions page by page, with a title search. The key sits under the full
 *  list's, so whatever refreshes that list refreshes these too. */
export function chatSessionPagesOptions(wsId: string, filters: ChatSessionPageFilters = {}) {
  return infiniteQueryOptions({
    queryKey: [...chatKeys.sessions(wsId), "pages", filters] as const,
    queryFn: ({ pageParam }) =>
      api.listChatSessionPage({ ...filters, cursor: pageParam ?? undefined }, { workspaceId: wsId }),
    initialPageParam: null as string | null,
    getNextPageParam: (page: ChatSessionPage) => page.next_cursor,
    placeholderData: keepPreviousData,
    staleTime: Infinity,
  });
}
