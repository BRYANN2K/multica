import { keepPreviousData, queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useWorkspaceId } from "../hooks";
import type { ChatWakeup, GitHubPullRequest } from "../types";
import { chatKeys } from "./queries";

export interface PullRequestRef {
  repo_owner: string;
  repo_name: string;
  number: number;
}

/** A pull request a chat talks about. `pull_request` is null until a machine has read it. */
export interface ChatPullRequest extends PullRequestRef {
  /** An agent of the chat opened it. */
  opened: boolean;
  /** The commit on screen: a merge approved here is for this one only. */
  head_sha: string;
  pull_request: GitHubPullRequest | null;
}

export interface ChatPullRequestWatch {
  rerun: number;
  repair: boolean;
  /** The commit a person approved to merge once green. */
  mergeHead: string | null;
}

export interface ChatPullRequestWatchInput {
  repo: string;
  number: number;
  rerun?: number;
  repair?: boolean;
  /** Empty takes the approval back. */
  merge_head?: string;
}

export const repoOf = (ref: PullRequestRef): string => `${ref.repo_owner}/${ref.repo_name}`;
export const pullRequestKey = (ref: PullRequestRef): string => `${repoOf(ref).toLowerCase()}#${ref.number}`;

const PULL_URL = /https?:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/gi;
/** `#194`, not the end of an address or of a longer word. */
const PULL_NUMBER = /(?:^|[\s([«"'`])#(\d+)\b/g;

/** The pull requests a text links to, each once. */
export function linkedPullRequests(text: string): PullRequestRef[] {
  const found = new Map<string, PullRequestRef>();
  for (const [, owner, name, number] of text.matchAll(PULL_URL)) {
    const ref = { repo_owner: owner!.toLowerCase(), repo_name: name!.toLowerCase(), number: Number(number) };
    if (ref.number > 0) found.set(pullRequestKey(ref), ref);
  }
  return [...found.values()];
}

interface Message {
  id: string;
  role: string;
  content: string;
  message_kind?: string;
}

/** Every pull request the messages link to, the latest named last. */
export function pullRequestsNamedIn(messages: readonly Message[]): PullRequestRef[] {
  const found = new Map<string, PullRequestRef>();
  for (const { content, message_kind: kind } of messages) {
    if (kind === "wakeup") continue;
    for (const ref of linkedPullRequests(content)) {
      const key = pullRequestKey(ref);
      found.delete(key);
      found.set(key, ref);
    }
  }
  return [...found.values()];
}

/**
 * The answer each pull request shows under: the last one that names it, by its
 * link, or by its number when only one of the chat has it.
 */
export function placePullRequests(
  messages: readonly Message[],
  pulls: readonly ChatPullRequest[],
): Map<string, ChatPullRequest[]> {
  const byKey = new Map(pulls.map((pull) => [pullRequestKey(pull), pull]));
  const byNumber = new Map<number, ChatPullRequest | null>();
  for (const pull of pulls) byNumber.set(pull.number, byNumber.has(pull.number) ? null : pull);
  const placed = new Map<string, ChatPullRequest[]>();
  const done = new Set<string>();
  for (let i = messages.length - 1; i >= 0 && done.size < byKey.size; i -= 1) {
    const { id, role, content } = messages[i]!;
    if (role !== "assistant") continue;
    const named = [
      ...linkedPullRequests(content).map((ref) => byKey.get(pullRequestKey(ref))),
      ...[...content.matchAll(PULL_NUMBER)].map(([, number]) => byNumber.get(Number(number))),
    ];
    for (const pull of named) {
      if (!pull?.pull_request || done.has(pullRequestKey(pull))) continue;
      done.add(pullRequestKey(pull));
      placed.set(id, [...(placed.get(id) ?? []), pull]);
    }
  }
  return placed;
}

/** The wakeup that watches a pull request, while it runs. */
export function watchOf(wakeups: readonly ChatWakeup[], ref: PullRequestRef): ChatWakeup | null {
  return (
    wakeups.find(({ status, condition }) => {
      if (status !== "active" || condition?.type !== "pull_request" || condition.event !== "watch") return false;
      return `${String(condition.repo).toLowerCase()}#${condition.number}` === pullRequestKey(ref);
    }) ?? null
  );
}

export function watchOptions(wakeup: ChatWakeup): ChatPullRequestWatch {
  const watch = (wakeup.condition?.watch ?? {}) as { rerun?: unknown; repair?: unknown; merge?: { head_sha?: unknown } | null };
  const head = watch.merge?.head_sha;
  return {
    rerun: typeof watch.rerun === "number" ? watch.rerun : 0,
    repair: watch.repair === true,
    mergeHead: typeof head === "string" && head ? head : null,
  };
}

/** How often a pull request nobody has read yet is asked for again, and for how long. */
const UNREAD_MS = 4_000;
const UNREAD_TRIES = 15;
const MAX_REFS = 50;

/** Names the pull requests of the messages on screen, and reads the state of all the chat has. */
export function chatPullRequestsOptions(sessionId: string, named: readonly PullRequestRef[]) {
  const refs = named.slice(-MAX_REFS);
  return queryOptions({
    queryKey: [...chatKeys.pullRequests(sessionId), refs.map(pullRequestKey).sort().join(" ")],
    queryFn: () => api.listChatPullRequests(sessionId, refs),
    enabled: !!sessionId,
    staleTime: Infinity,
    // Another chat's pull requests must not show, even for a moment.
    placeholderData: (before, query) => (query?.queryKey[2] === sessionId ? keepPreviousData(before) : undefined),
    refetchInterval: ({ state }) =>
      state.data?.some((pull) => !pull.pull_request) && state.dataUpdateCount < UNREAD_TRIES ? UNREAD_MS : false,
  });
}

/** Start the watch of a pull request, or change what the agent may do. */
export function useWatchChatPullRequest(sessionId: string) {
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  return useMutation({
    mutationFn: (input: ChatPullRequestWatchInput) => api.watchChatPullRequest(sessionId, input),
    onSuccess: (saved) => {
      if (!saved) return;
      qc.setQueryData<ChatWakeup[]>(chatKeys.wakeups(sessionId), (old = []) => [saved, ...old.filter(({ id }) => id !== saved.id)]);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: chatKeys.wakeups(sessionId) });
      void qc.invalidateQueries({ queryKey: chatKeys.myWakeups(wsId) });
    },
  });
}

export const CHAT_PULL_REQUEST_WATCH_KEY = "chat_pull_request_watch";

/** What a new watch may do, for the whole workspace. The server holds the same defaults. */
export interface ChatPullRequestWatchSettings {
  on_open: boolean;
  rerun: number;
  repair: boolean;
  days: number;
  max_turns: number;
}

export const DEFAULT_WATCH_SETTINGS: ChatPullRequestWatchSettings = { on_open: true, rerun: 1, repair: false, days: 7, max_turns: 6 };

/** The bounds the server accepts. */
export const WATCH_LIMITS = { rerun: [0, 5], days: [1, 7], max_turns: [1, 50] } as const;

export function parseWatchSettings(settings: Record<string, unknown> | null | undefined): ChatPullRequestWatchSettings {
  const saved = settings?.[CHAT_PULL_REQUEST_WATCH_KEY];
  const out = { ...DEFAULT_WATCH_SETTINGS };
  if (!saved || typeof saved !== "object") return out;
  for (const key of ["on_open", "repair"] as const) {
    const value = (saved as Record<string, unknown>)[key];
    if (typeof value === "boolean") out[key] = value;
  }
  for (const key of ["rerun", "days", "max_turns"] as const) {
    const value = (saved as Record<string, unknown>)[key];
    const [min, max] = WATCH_LIMITS[key];
    if (typeof value === "number" && value >= min && value <= max) out[key] = value;
  }
  return out;
}
