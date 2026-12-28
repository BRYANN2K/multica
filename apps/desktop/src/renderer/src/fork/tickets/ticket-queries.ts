import { keepPreviousData, queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { ForkTicket, ForkTicketPatch, ForkTicketRef, ForkTicketsRead } from "@shared/fork-tickets";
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

/** What went wrong, without the name of the channel Electron puts in front. */
export const reasonOf = (error: Error): string =>
  error.message.replace(/^Error invoking remote method '[^']*': (\w*Error: )?/, "");

const failed = (title: string) => (error: Error) => void toast.error(title, { description: reasonOf(error) });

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
  const qc = useQueryClient();
  const write = (change: (ticket: ForkTicket) => ForkTicket) =>
    qc.setQueriesData<ForkTicketsRead>({ queryKey: keys.lists }, (read) =>
      read && { ...read, tickets: read.tickets.map((ticket) => (sameTicket(before)(ticket) ? change(ticket) : ticket)) },
    );
  return useMutation({
    mutationFn: ({ patch }: { patch: ForkTicketPatch; shown?: Partial<ForkTicket> }) =>
      api().update({ provider: before.provider, id: before.id }, patch),
    onMutate: async ({ shown }) => {
      await qc.cancelQueries({ queryKey: keys.lists });
      if (shown) write((ticket) => ({ ...ticket, ...shown }));
      return before;
    },
    onSuccess: (ticket) => write(() => ticket),
    onError: (error, _change, previous) => {
      failed(`${before.id} was not changed`)(error);
      if (previous) write(() => previous);
      void qc.invalidateQueries({ queryKey: keys.lists });
    },
  });
}

export function useCommentTicket(ref: ForkTicketRef) {
  return useMutation({
    mutationFn: (body: string) => api().comment({ provider: ref.provider, id: ref.id }, body),
    onSuccess: () => void toast.success(`Comment sent to ${ref.id}`),
    onError: failed("Comment not sent"),
  });
}
