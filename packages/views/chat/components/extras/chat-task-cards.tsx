"use client";

import { createContext, use, useMemo, type ReactNode } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { agentTaskSnapshotOptions } from "@multica/core/agents";
import { useWorkspaceId } from "@multica/core/hooks";
import { countHeld } from "@multica/core/issues/proofs";
import { issueDetailOptions, issueIdentifierOptions, issueTimelineOptions } from "@multica/core/issues/queries";
import { issueRouteRef, useCurrentWorkspace, useWorkspacePaths } from "@multica/core/paths";
import type { ChatMessage, Issue } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { placeNamedIssues, type NamedIssueRef } from "../../lib/named-issues";
import { ActorAvatar } from "../../../common/actor-avatar";
import { BotRing, type BotRingState } from "../../../common/bot-ring";
import { useT } from "../../../i18n";
import { useCardCriteria } from "../../../issues/components/criteria/criteria-section";
import { StatusIcon } from "../../../issues/components/status-icon";
import { useIssuePeekActions } from "../../../issues/surface/peek-context";
import { useTaskStepLabel } from "../../../issues/utils/step-label";
import { isIssueWaiting } from "../../../issues/utils/waiting";
import { useNavigation } from "../../../navigation";

const NO_TASKS: ReadonlyMap<string, NamedIssueRef[]> = new Map();
const TasksContext = createContext(NO_TASKS);

const isId = (ref: NamedIssueRef) => /^[0-9a-f-]{36}$/i.test(ref);

/**
 * The tasks behind the names. An identifier is looked up once, then read under
 * the task's id like any open task, so it moves live.
 */
export function useNamedIssueData(wsId: string, refs: readonly NamedIssueRef[]) {
  const lookups = useQueries({
    queries: refs.map((ref) => ({ ...issueIdentifierOptions(wsId, ref), enabled: !isId(ref) })),
  });
  const details = useQueries({
    queries: refs.map((ref, index) => {
      const id = isId(ref) ? ref : (lookups[index]?.data?.id ?? "");
      return { ...issueDetailOptions(wsId, id), enabled: !!id };
    }),
  });
  return {
    issues: details.map((query) => query.data),
    fetching: [...lookups, ...details].some((query) => query.isFetching),
  };
}

export function useNamedIssues(messages: readonly ChatMessage[]) {
  const prefix = useCurrentWorkspace()?.issue_prefix;
  return useMemo(() => placeNamedIssues(messages, prefix), [messages, prefix]);
}

export function ChatTasksProvider({ messages, children }: { messages: readonly ChatMessage[]; children: ReactNode }) {
  return <TasksContext value={useNamedIssues(messages)}>{children}</TasksContext>;
}

/** Under an answer: one live line for each task it is the last to name. */
export function MessageTasks({ messageId }: { messageId: string }) {
  const refs = use(TasksContext).get(messageId);
  if (!refs) return null;
  return (
    <div data-slot="message-tasks" className="flex flex-col gap-1 pt-1">
      {refs.map((ref) => (
        <TaskCard key={ref} issueRef={ref} />
      ))}
    </div>
  );
}

function TaskCard({ issueRef }: { issueRef: NamedIssueRef }) {
  const wsId = useWorkspaceId();
  const [issue] = useNamedIssueData(wsId, [issueRef]).issues;
  return issue ? <TaskLine issue={issue} wsId={wsId} /> : null;
}

function TaskLine({ issue, wsId }: { issue: Issue; wsId: string }) {
  const { t } = useT("chat");
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const peek = useIssuePeekActions();
  const statusLabel = useTaskStepLabel(issue);
  const { getActorName } = useActorName();
  const { data: timeline = [] } = useQuery(issueTimelineOptions(issue.id));
  const { rows } = useCardCriteria(issue, timeline);
  const { data: running = false } = useQuery({
    ...agentTaskSnapshotOptions(wsId),
    select: (tasks) => tasks.some((task) => task.issue_id === issue.id && task.status === "running"),
  });
  const state: BotRingState = running ? "work" : isIssueWaiting(issue) ? "wait" : "rest";
  const stateLabel = state === "rest" ? undefined : t(($) => $.task_card[state]);
  return (
    <button
      type="button"
      data-slot="chat-task-card"
      onClick={() => (peek ? peek.open(issue.id) : push(paths.issueDetail(issueRouteRef(issue))))}
      className="flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-xl border border-surface-border bg-surface px-4 py-2 text-left text-label shadow-surface outline-none transition-colors duration-150 hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring motion-reduce:transition-none"
    >
      <StatusIcon status={issue.status} />
      <span className="shrink-0 text-muted-foreground tabular-nums">{issue.identifier}</span>
      <span className="min-w-0 flex-1 truncate font-medium text-foreground">{issue.title}</span>
      <span className="shrink-0 text-caption text-muted-foreground">{statusLabel(issue.status)}</span>
      {stateLabel && <span className="sr-only">{stateLabel}</span>}
      {rows.length > 0 && (
        <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
          {t(($) => $.task_card.criteria, { held: countHeld(rows), count: rows.length })}
        </span>
      )}
      {issue.assignee_type && issue.assignee_id && (
        <span className="flex shrink-0 items-center gap-1.5 text-caption text-muted-foreground">
          <span className="relative inline-flex">
            <ActorAvatar actorType={issue.assignee_type} actorId={issue.assignee_id} size="sm" profileLink={false} />
            <BotRing state={state} small />
          </span>
          <span className="max-w-24 truncate">{getActorName(issue.assignee_type, issue.assignee_id)}</span>
        </span>
      )}
    </button>
  );
}
