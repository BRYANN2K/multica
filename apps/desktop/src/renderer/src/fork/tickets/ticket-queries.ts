import { keepPreviousData, queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useT } from "@multica/views/i18n";
import type { ForkTicket, ForkTicketPatch, ForkTicketRef, ForkTicketsOpenRequest, ForkTicketsRead } from "@shared/fork-tickets";
import { explain } from "../shared/known-errors";
import type { WorkbenchT } from "../shared/workbench-t";
import { sameTicket } from "./ticket-model";

const api = () => window.desktopAPI.forkWorkbench.tickets;

/** Others move tickets too, while the issue is on screen. */
const TICKETS_MS = 60_000;

const keys = {
  accounts: ["fork", "tickets", "accounts"] as const,
  lists: ["fork", "tickets", "list"] as const,
};

export const ticketAccountsOptions = () =>
  queryOptions({ queryKey: keys.accounts, queryFn: () => api().accounts(), staleTime: 5 * 60_000 });

export const ticketsOptions = (refs: ForkTicketRef[]) =>
  queryOptions({
    queryKey: [...keys.lists, refs.map(({ provider, id }) => `${provider}:${id}`).sort()],
    queryFn: () => api().read(refs.map(({ provider, id }) => ({ provider, id }))),
    enabled: refs.length > 0,
    staleTime: TICKETS_MS / 2,
    refetchInterval: TICKETS_MS,
    placeholderData: keepPreviousData,
  });

export const ticketChoicesOptions = ({ provider, id }: ForkTicketRef) =>
  queryOptions({
    queryKey: ["fork", "tickets", "choices", provider, id],
    queryFn: () => api().choices({ provider, id }),
    staleTime: 5 * 60_000,
  });

export const ticketSearchOptions = (query: string, enabled: boolean) =>
  queryOptions({
    queryKey: ["fork", "tickets", "search", query],
    queryFn: () => api().search(query),
    enabled: enabled && query.length > 2,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });

/** Every open ticket of these places, read again every `minutes` while the app is in front. */
export const openTicketsOptions = (request: ForkTicketsOpenRequest, minutes: number) =>
  queryOptions({
    queryKey: [...keys.lists, "open", request],
    queryFn: () => api().open(request),
    staleTime: minutes ? minutes * 30_000 : Infinity,
    refetchInterval: minutes ? minutes * 60_000 : false,
    placeholderData: keepPreviousData,
  });

export function useRefreshOpenTickets() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: [...keys.lists, "open"] });
}

const failed = (title: string, t: WorkbenchT) => (error: Error) =>
  void toast.error(title, { description: explain(t, error) });

export function useConnectLinear() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (key: string) => api().connectLinear(key),
    onSuccess: (accounts) => {
      qc.setQueryData(keys.accounts, accounts);
      void qc.invalidateQueries({ queryKey: keys.lists });
    },
  });
}

/** Change a ticket where it lives, and show it changed at once. */
export function useUpdateTicket(before: ForkTicket) {
  const { t } = useT("workbench");
  const qc = useQueryClient();
  const refreshOpen = useRefreshOpenTickets();
  const write = (change: (ticket: ForkTicket) => ForkTicket) =>
    qc.setQueriesData<ForkTicketsRead>({ queryKey: keys.lists }, (read) =>
      read && { ...read, tickets: read.tickets.map((ticket) => (sameTicket(before)(ticket) ? { ...ticket, ...change(ticket) } : ticket)) },
    );
  return useMutation({
    mutationFn: ({ patch }: { patch: ForkTicketPatch; shown?: Partial<ForkTicket> }) =>
      api().update({ provider: before.provider, id: before.id }, patch),
    onMutate: async ({ shown }) => {
      await qc.cancelQueries({ queryKey: keys.lists });
      if (shown) write((ticket) => ({ ...ticket, ...shown }));
      return before;
    },
    onSuccess: (ticket, { patch }) => {
      write(() => ticket);
      // Whose it is decides where it is listed.
      if (patch.assigneeId !== undefined || patch.stateId) refreshOpen();
    },
    onError: (error, _change, previous) => {
      failed(t(($) => $.tickets.not_changed, { ticket: before.id }), t)(error);
      if (previous) write(() => previous);
      void qc.invalidateQueries({ queryKey: keys.lists });
    },
  });
}

export function useCommentTicket(ref: ForkTicketRef) {
  const { t } = useT("workbench");
  return useMutation({
    mutationFn: (body: string) => api().comment({ provider: ref.provider, id: ref.id }, body),
    onSuccess: () => void toast.success(t(($) => $.tickets.comment_sent, { ticket: ref.id })),
    onError: failed(t(($) => $.tickets.comment_not_sent), t),
  });
}
