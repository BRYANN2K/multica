"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  chatPullRequestsOptions,
  placePullRequests,
  pullRequestKey,
  pullRequestsNamedIn,
  type ChatPullRequest,
} from "@multica/core/chat/pull-requests";
import type { ChatMessage, ChatWakeup } from "@multica/core/types";
import { PullCard } from "./pull-card";

export interface DiscussionPulls {
  sessionId: string;
  agentId: string | undefined;
  wakeups: readonly ChatWakeup[];
  byMessage: ReadonlyMap<string, ChatPullRequest[]>;
  /** Posts a message as the person. Null where nothing can be sent. */
  say: ((text: string) => void) | null;
}

const NONE: readonly ChatWakeup[] = [];
const NO_PULLS: ChatPullRequest[] = [];
const PullsContext = createContext<DiscussionPulls | null>(null);

/** The pull requests a chat talks about, the latest one named last. */
export function useDiscussionPulls(sessionId: string | null | undefined, messages: readonly ChatMessage[]): ChatPullRequest[] {
  const named = useMemo(() => pullRequestsNamedIn(messages), [messages]);
  const { data } = useQuery(chatPullRequestsOptions(sessionId ?? "", named));
  return sessionId ? (data ?? NO_PULLS) : NO_PULLS;
}

export function DiscussionPullsProvider({
  sessionId,
  messages,
  agentId,
  wakeups = NONE,
  say,
  children,
}: {
  sessionId: string | null;
  messages: readonly ChatMessage[];
  agentId: string | undefined;
  wakeups?: readonly ChatWakeup[];
  say: ((text: string) => void) | null;
  children: ReactNode;
}) {
  const pulls = useDiscussionPulls(sessionId, messages);
  const byMessage = useMemo(() => placePullRequests(messages, pulls), [messages, pulls]);
  const value = useMemo(
    () => (sessionId && byMessage.size > 0 ? { sessionId, agentId, wakeups, byMessage, say } : null),
    [sessionId, agentId, wakeups, byMessage, say],
  );
  return <PullsContext.Provider value={value}>{children}</PullsContext.Provider>;
}

/** Under an answer: a live card for each pull request it is the last to name. */
export function MessagePulls({ messageId }: { messageId: string }) {
  const discussion = useContext(PullsContext);
  const pulls = discussion?.byMessage.get(messageId);
  if (!discussion || !pulls) return null;
  const open = pulls.filter(({ pull_request: pull }) => pull?.state === "open" || pull?.state === "draft");
  return (
    <div data-slot="message-pulls" className="flex flex-col gap-1.5 pt-1">
      {pulls.map((pull) => (
        <PullCard key={pullRequestKey(pull)} pull={pull} startOpen={open.length === 1 && open[0] === pull} {...discussion} />
      ))}
    </div>
  );
}
