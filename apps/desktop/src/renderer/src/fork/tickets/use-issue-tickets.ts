// The tickets of an issue: those linked to it, those its pull requests are
// about, and those its text names.

import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { issuePullRequestsOptions } from "@multica/core/github";
import { useWorkspaceId } from "@multica/core/hooks";
import { useSetIssueMetadata } from "@multica/core/issues/metadata";
import { issueDetailOptions } from "@multica/core/issues/queries";
import { issueBehavesAsAny } from "@multica/core/issues";
import { useCurrentWorkspace } from "@multica/core/paths";
import type { GitHubPullRequest } from "@multica/core/types";
import type { ForkTicket, ForkTicketRef } from "@shared/fork-tickets";
import { isOpen } from "../shared/issue-pulls";
import { useForkSettings } from "../shared/settings-store";
import {
  branchTicket,
  citedTickets,
  namesLinear,
  sameTicket,
  storedTickets,
  ticketKey,
  type LinkedTicket,
} from "./ticket-model";
import { ticketAccountsOptions, ticketsOptions } from "./ticket-queries";

export interface IssueTicket extends ForkTicketRef {
  key: string;
  url: string;
  /** Null while it cannot be read: the link still works. */
  ticket: ForkTicket | null;
  pr: GitHubPullRequest | null;
}

const NO_PRS: GitHubPullRequest[] = [];
/** Links being written, so that drawing twice does not write twice. */
const writing = new Set<string>();

export function useIssueTickets(issueId: string) {
  const wsId = useWorkspaceId();
  const own = useCurrentWorkspace()?.issue_prefix ?? "";
  const { data: issue } = useQuery(issueDetailOptions(wsId, issueId));
  const prs = useQuery(issuePullRequestsOptions(issueId)).data?.pull_requests ?? NO_PRS;
  const accounts = useQuery(ticketAccountsOptions()).data;
  const { mutate: setMetadata } = useSetIssueMetadata(issueId);

  const text = issue ? `${issue.title}\n${issue.description ?? ""}` : "";
  const metadata = issue?.metadata;
  const found = useMemo(() => {
    // An identifier of this workspace is an issue here, not a ticket elsewhere.
    const teams = new Set(accounts?.linear?.teams.filter((team) => team !== own));
    const { linked, removed } = storedTickets(metadata ?? {});
    const isLinked = (ref: ForkTicketRef) => linked.some(sameTicket(ref));
    const prOf = new Map<string, GitHubPullRequest>();
    const worked: ForkTicketRef[] = [];
    for (const pr of prs) {
      const ref = branchTicket(pr.branch, teams);
      if (!ref) continue;
      const key = ticketKey(ref);
      if (!isLinked(ref) && !removed.has(key) && !prOf.has(key)) worked.push(ref);
      // A second pull request for a ticket matters more while it is open.
      if (!prOf.has(key) || isOpen(pr)) prOf.set(key, pr);
    }
    const cited = citedTickets(text, teams).filter(
      (ref) => !isLinked(ref) && !removed.has(ticketKey(ref)) && !worked.some(sameTicket(ref)),
    );
    return { linked, prOf, worked, cited, refs: [...linked, ...worked, ...cited] };
  }, [accounts, metadata, own, prs, text]);

  const { linkBranchTickets, suggestTickets } = useForkSettings();
  const { linked, prOf, worked, cited, refs } = found;
  const { data: read } = useQuery(ticketsOptions(refs));
  const ticketOf = (ref: ForkTicketRef) => read?.tickets.find(sameTicket(ref)) ?? null;
  const toRow = (ref: ForkTicketRef | LinkedTicket): IssueTicket[] => {
    const ticket = ticketOf(ref);
    const url = ticket?.url ?? ("url" in ref ? ref.url : "");
    const key = ticketKey(ref);
    return url ? [{ provider: ref.provider, id: ref.id, key, url, ticket, pr: prOf.get(key) ?? null }] : [];
  };
  // In the order of the work, then those nobody started.
  const tickets = [...linked, ...(linkBranchTickets ? worked : [])]
    .flatMap(toRow)
    .sort(
      (a, b) =>
        (a.pr?.number ?? Infinity) - (b.pr?.number ?? Infinity) ||
        a.key.localeCompare(b.key, undefined, { numeric: true }),
    );

  // What a pull request is about is linked for good, so agents know it too.
  const toStore = issue && linkBranchTickets && !issueBehavesAsAny(issue, ["done", "closed"]) ? worked.flatMap(toRow) : [];
  useEffect(() => {
    for (const { key, url } of toStore) {
      const link = `${issueId}:${key}`;
      if (writing.has(link)) continue;
      writing.add(link);
      setMetadata({ key, value: url });
    }
  });

  return {
    tickets,
    /** Named in the text, and real. */
    suggested: suggestTickets ? (linkBranchTickets ? cited : [...worked, ...cited]).flatMap(toRow) : [],
    accounts,
    errors: [...new Set([...(accounts?.linearError ? [accounts.linearError] : []), ...Object.values(read?.errors ?? {})])],
    needsLinear: accounts?.linear === null && !accounts.linearError && namesLinear(text, prs, own),
    link: (ticket: Pick<IssueTicket, "key" | "url">) => setMetadata({ key: ticket.key, value: ticket.url }),
    unlink: (ticket: Pick<IssueTicket, "key">) => setMetadata({ key: ticket.key, value: false }),
  };
}
