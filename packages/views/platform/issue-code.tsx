import { createContext, useContext, type ComponentType, type ReactNode, type Ref } from "react";
import type { GitHubPullRequest, IssueEnvironment } from "@multica/core/types";

/** What the host adds to the pull requests section of an issue. */
export interface IssueCodeSection {
  /** After the title. */
  status: ReactNode;
  actions: ReactNode;
  /** Code no pull request shows yet. It keeps the section on screen without one. */
  work: ReactNode;
}

/** What the host adds to one pull request. */
export interface PullRequestCode {
  /** Files that stop the merge. Empty when there are none, or nobody looked. */
  conflicts: string[];
  /** On the line of the number. */
  progress: ReactNode;
  /** Under the row. */
  files: ReactNode;
}

/** What the host runs itself, among the environments of an issue. */
export interface IssueRuns {
  /** How many are up. */
  live: number;
  rows: ReactNode;
}

/** What the host knows of the code behind the proofs of an issue. */
export interface IssueProofCode {
  /** The commit each pull request is at now. */
  heads: readonly string[];
  /** Starts the app of the issue, or says why it cannot. */
  app: ReactNode;
}

/** What a page shown inside the app can be asked to do. */
export interface HostPageHandle {
  back: () => void;
  reload: () => void;
}

/**
 * A host that can read code itself, such as Desktop with the repository on the
 * same machine. Without one, pull requests open where they are hosted.
 */
export interface IssueCode {
  useSection: (issueId: string, identifier: string) => IssueCodeSection | null;
  /** `lead` is the first pull request to look at. */
  usePullRequest: (issueId: string, pr: GitHubPullRequest, lead: boolean) => PullRequestCode | null;
  /** Null when pull requests open where they are hosted. */
  open: ((issueId: string, pr: GitHubPullRequest) => void) | null;
  /** The tickets of other trackers an issue covers. */
  Tickets: ComponentType<{ issueId: string }> | null;
  /** The same, as one row of chips under a title, with a way to link another. */
  TicketChips?: ComponentType<{ issueId: string }>;
  /** A web page shown inside the app, filling its box. Without it, pages open in the browser. */
  Page?: ComponentType<{ url: string; ref?: Ref<HostPageHandle> }>;
  useRuns: (issueId: string) => IssueRuns | null;
  useProofCode: (issueId: string) => IssueProofCode | null;
  /** Environments folded away under a line of their own. */
  passing: { matches: (env: IssueEnvironment, now: number) => boolean } | null;
}

const Context = createContext<IssueCode>({
  useSection: () => null,
  usePullRequest: () => null,
  open: null,
  Tickets: null,
  useRuns: () => null,
  useProofCode: () => null,
  passing: null,
});
/** Give it one value for its whole life: rows call its hooks. */
export const IssueCodeProvider = Context.Provider;
export const useIssueCode = () => useContext(Context);

export function IssueTickets({ issueId }: { issueId: string }) {
  const { Tickets } = useIssueCode();
  return Tickets && <Tickets issueId={issueId} />;
}
