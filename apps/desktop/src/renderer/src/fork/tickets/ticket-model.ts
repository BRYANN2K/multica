// Which tickets an issue covers. A link is one key of the issue's metadata,
// with the address of the ticket as its value: agents read it with the issue.

import type { GitHubPullRequest, IssueMetadata, IssueMetadataValue } from "@multica/core/types";
import type { ForkTicketRef } from "@shared/fork-tickets";

/** What the server takes as a key. */
const MAX_KEY = 64;

export const ticketKey = ({ provider, id }: ForkTicketRef): string =>
  // The end tells two of them apart, so a long name loses its beginning.
  `${provider}.${id.replace(/[^\w.-]/g, ".").slice(-(MAX_KEY - provider.length - 1))}`;

export const sameTicket = (a: ForkTicketRef) => (b: ForkTicketRef) =>
  a.provider === b.provider && a.id.toLowerCase() === b.id.toLowerCase();

export interface LinkedTicket extends ForkTicketRef {
  url: string;
}

const ADDRESSES: [RegExp, (match: RegExpExecArray) => ForkTicketRef][] = [
  [
    /^https:\/\/linear\.app\/[\w-]+\/issue\/([A-Za-z][A-Za-z0-9]*-\d+)(?![\w])/,
    ([, id]) => ({ provider: "linear", id: id!.toUpperCase() }),
  ],
  [
    /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)(?![\w])/,
    ([, repo, number]) => ({ provider: "github", id: `${repo}#${number}` }),
  ],
  [
    /^https:\/\/[\w.-]+(?::\d+)?\/(?:jira\/)?browse\/([A-Z][A-Z0-9_]*-\d+)(?![\w])/,
    ([, id]) => ({ provider: "jira", id: id! }),
  ],
];

/** The ticket an address leads to. */
export function ticketAt(url: string): LinkedTicket | null {
  for (const [address, read] of ADDRESSES) {
    const match = address.exec(url);
    if (match) return { ...read(match), url };
  }
  return null;
}

/** What someone types to link a ticket: its address, `ABC-12`, or `owner/name#12`. */
export function parseTicket(text: string): ForkTicketRef | LinkedTicket | null {
  const typed = text.trim();
  const linked = ticketAt(typed.replace(/^(?=(linear\.app|github\.com)\/)/, "https://"));
  if (linked) return linked;
  if (/^[A-Za-z][A-Za-z0-9]{0,9}-\d+$/.test(typed)) return { provider: "linear", id: typed.toUpperCase() };
  if (/^[\w.-]+\/[\w.-]+#\d+$/.test(typed)) return { provider: "github", id: typed };
  return null;
}

/** Links kept on the issue. One set to `false` was taken off, and stays off. */
export function storedTickets(metadata: IssueMetadata): { linked: LinkedTicket[]; removed: Set<string> } {
  const linked: LinkedTicket[] = [];
  const removed = new Set<string>();
  for (const [key, value] of Object.entries(metadata) as [string, IssueMetadataValue][]) {
    if (!/^(linear|github|jira)\./.test(key)) continue;
    if (value === false) removed.add(key);
    const ticket = typeof value === "string" ? ticketAt(value) : null;
    if (ticket && ticketKey(ticket) === key) linked.push(ticket);
  }
  return { linked, removed };
}

const IDENTIFIER = /(?<![\w/.-])([A-Z][A-Z0-9]{0,9})-(\d+)(?![\w-])/g;

/** Tickets a text names, by address or by identifier of one of `teams`. */
export function citedTickets(text: string, teams: ReadonlySet<string>): (ForkTicketRef | LinkedTicket)[] {
  const found = new Map<string, ForkTicketRef | LinkedTicket>();
  const add = (ticket: ForkTicketRef | LinkedTicket | null) => {
    if (ticket && !found.has(ticketKey(ticket))) found.set(ticketKey(ticket), ticket);
  };
  for (const [url] of text.matchAll(/https:\/\/[^\s<>()[\]"'`]+/g)) add(ticketAt(url));
  for (const [id, team] of text.matchAll(IDENTIFIER)) if (teams.has(team!)) add({ provider: "linear", id });
  return [...found.values()];
}

/** `feat/abc-12-short-name` is the work of ABC-12. */
export function branchTicket(branch: string | null | undefined, teams: ReadonlySet<string>): ForkTicketRef | null {
  for (const [, team, number] of (branch ?? "").matchAll(/(?<![a-z0-9])([a-z][a-z0-9]{0,9})-(\d+)(?![a-z0-9])/gi)) {
    if (teams.has(team!.toUpperCase())) return { provider: "linear", id: `${team!.toUpperCase()}-${number}` };
  }
  return null;
}

/** Whether the issue names tickets nobody can read before Linear is connected. */
export function namesLinear(text: string, prs: Pick<GitHubPullRequest, "branch">[], own: string): boolean {
  if (/linear\.app\/[\w-]+\/issue\//.test(text)) return true;
  const teams = new Set([...text.matchAll(IDENTIFIER)].map(([, team]) => team!).filter((team) => team !== own));
  return (/\blinear\b/i.test(text) && teams.size > 0) || prs.some(({ branch }) => branchTicket(branch, teams));
}
