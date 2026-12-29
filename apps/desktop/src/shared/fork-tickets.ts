// Tickets of other trackers, linked to an issue. They stay where they are:
// the app reads them, and changes them when the person does.

export const FORK_TICKET_ACCOUNTS = "fork-tickets:accounts";
export const FORK_TICKET_CONNECT = "fork-tickets:connect";
export const FORK_TICKET_READ = "fork-tickets:read";
export const FORK_TICKET_CHOICES = "fork-tickets:choices";
export const FORK_TICKET_UPDATE = "fork-tickets:update";
export const FORK_TICKET_COMMENT = "fork-tickets:comment";
export const FORK_TICKET_SEARCH = "fork-tickets:search";
export const FORK_TICKET_OPEN = "fork-tickets:open";
export const FORK_TICKET_TAKE = "fork-tickets:take";

export type ForkTicketProvider = "linear" | "github" | "jira";

export interface ForkTicketRef {
  provider: ForkTicketProvider;
  /** `ABC-12`, or `owner/name#12` on GitHub. */
  id: string;
}

export interface ForkTicketState {
  id: string;
  name: string;
  kind: "backlog" | "todo" | "in_progress" | "in_review" | "done" | "cancelled";
}

export interface ForkTicketPerson {
  id: string;
  name: string;
}

export interface ForkTicket extends ForkTicketRef {
  url: string;
  title: string;
  description: string;
  state: ForkTicketState;
  assignee: ForkTicketPerson | null;
  /** Null where tickets have none. */
  priority: ForkTicketPriority | null;
}

/** A pull request that will close a ticket. */
export interface ForkTicketPull {
  /** `owner/name#12`. */
  id: string;
  url: string;
  draft: boolean;
}

/** A ticket nobody finished, with what a list of them shows. */
export interface ForkOpenTicket extends ForkTicket {
  provider: Exclude<ForkTicketProvider, "jira">;
  /** Where it is from: `linear:ABC`, or `github:owner/name`. */
  source: string;
  /** Assigned to the person signed in here. */
  mine: boolean;
  author: string;
  updatedAt: string;
  labels: string[];
  pulls: ForkTicketPull[];
}

export interface ForkTicketsOpenRequest {
  /** `owner/name`, as the projects name them. Never the repository one was forked from. */
  repos: string[];
  /** Linear teams to leave out. */
  hiddenTeams: string[];
}

export interface ForkTicketsOpen {
  tickets: ForkOpenTicket[];
  errors: Partial<Record<ForkTicketProvider, string>>;
  /** Repositories GitHub does not show to this account. */
  unread: string[];
  /** Sources with more tickets than were read. */
  cut: string[];
}

export const FORK_TICKET_PRIORITIES = ["none", "urgent", "high", "medium", "low"] as const;
export type ForkTicketPriority = (typeof FORK_TICKET_PRIORITIES)[number];

export interface ForkTicketPatch {
  title?: string;
  stateId?: string;
  assigneeId?: string | null;
  priority?: ForkTicketPriority;
}

export interface ForkTicketChoices {
  states: ForkTicketState[];
  people: ForkTicketPerson[];
}

/** Who the app is, in each tracker it can read. Null when it is nobody. */
export interface ForkTicketAccounts {
  linear: { id: string; name: string; teams: string[] } | null;
  /** Set when a key is kept and Linear did not answer to it. */
  linearError: string | null;
  github: { name: string } | null;
}

export interface ForkTicketsRead {
  /** Those that exist and could be read. */
  tickets: ForkTicket[];
  errors: Partial<Record<ForkTicketProvider, string>>;
}

export interface ForkTicketsApi {
  /** `again` asks GitHub anew instead of trusting the last answer. */
  accounts: (again?: boolean) => Promise<ForkTicketAccounts>;
  /** Keep a Linear key, encrypted, once it is known to work. An empty one forgets it. */
  connectLinear: (key: string) => Promise<ForkTicketAccounts>;
  read: (refs: ForkTicketRef[]) => Promise<ForkTicketsRead>;
  choices: (ref: ForkTicketRef) => Promise<ForkTicketChoices>;
  update: (ref: ForkTicketRef, patch: ForkTicketPatch) => Promise<ForkTicket>;
  comment: (ref: ForkTicketRef, body: string) => Promise<void>;
  search: (query: string) => Promise<ForkTicket[]>;
  open: (request: ForkTicketsOpenRequest) => Promise<ForkTicketsOpen>;
  /** Give a ticket to the person signed in, and say it is under way where the tracker has a state for that. */
  take: (ref: ForkTicketRef) => Promise<ForkTicket>;
}
