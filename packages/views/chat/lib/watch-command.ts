import { linkedPullRequests, pullRequestKey, repoOf, type PullRequestRef } from "@multica/core/chat/pull-requests";

const COMMAND = /^\/watch(?:\s+([\s\S]*))?$/i;

/** What follows `/watch` in the message box, or null when it is not that command. */
export function watchArgument(draft: string): string | null {
  const match = COMMAND.exec(draft.trim());
  return match ? (match[1] ?? "").trim() : null;
}

const repoRef = (url: string): Omit<PullRequestRef, "number"> | null => {
  const match = /github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(url);
  return match ? { repo_owner: match[1]!.toLowerCase(), repo_name: match[2]!.toLowerCase() } : null;
};

/**
 * The pull requests an argument can mean: an address is one, a number is that
 * number in the chat's repositories (else the workspace's), nothing is every
 * one the chat talks about.
 */
export function watchCandidates(
  argument: string,
  chatPulls: readonly PullRequestRef[],
  repoUrls: readonly string[],
): PullRequestRef[] {
  if (!argument) return [...chatPulls];
  const linked = linkedPullRequests(argument);
  if (linked.length > 0) return linked;
  const number = Number(/^#?(\d+)$/.exec(argument)?.[1]);
  if (!number) {
    const wanted = argument.toLowerCase();
    return chatPulls.filter((pull) => pullRequestKey(pull).includes(wanted));
  }
  const known = chatPulls.filter((pull) => pull.number === number);
  if (known.length > 0) return known;
  const repos = chatPulls.length > 0 ? chatPulls : repoUrls.flatMap((url) => repoRef(url) ?? []);
  const unique = new Map(repos.map((repo) => [repoOf({ ...repo, number }).toLowerCase(), repo]));
  return [...unique.values()].map(({ repo_owner, repo_name }) => ({ repo_owner, repo_name, number }));
}
