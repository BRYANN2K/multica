"use client";

import { useCallback, useMemo } from "react";
import { useQueries, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { agentTaskSnapshotOptions } from "@multica/core/agents";
import { chatMessagesOptions } from "@multica/core/chat/queries";
import { issueDetailOptions } from "@multica/core/issues/queries";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import type { ChatMessage, Issue } from "@multica/core/types";
import { ListChecks } from "@multica/ui/icons";
import { useStatusLabel } from "../../issues/utils/status-label";
import { AppLink } from "../../navigation";
import { useT } from "../../i18n";
import { useBlockSessionId, usePanelContext } from "../panel-context";
import { BlockFrame, ROW_BUTTON, StateDot, type BlockProps } from "./frame";

const SHOWN = 6;
const MENTION = /mention:\/\/issue\/([0-9a-fA-F-]{36})/g;
const NONE: ChatMessage[] = [];

/** The tasks a chat names, the latest first. */
export function tasksNamed(messages: readonly Pick<ChatMessage, "content">[]): string[] {
  const ids: string[] = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    for (const [, id] of messages[i]!.content.matchAll(MENTION)) if (!ids.includes(id!)) ids.push(id!);
  }
  return ids;
}

/** In a chat, the tasks it names; elsewhere, those the agent is working on now. */
export function TasksBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  const { wsId, agent } = usePanelContext();
  const paths = useWorkspacePaths();
  const statusLabel = useStatusLabel(wsId);
  const sessionId = useBlockSessionId(block);
  const { data: messages = NONE } = useQuery({ ...chatMessagesOptions(sessionId ?? ""), enabled: !!sessionId });
  const { data: runs = [] } = useQuery({ ...agentTaskSnapshotOptions(wsId), enabled: !sessionId });
  const ids = useMemo(() => {
    const found = sessionId
      ? tasksNamed(messages)
      : runs.filter((r) => r.status === "running" && r.issue_id && r.agent_id === agent?.id).map((r) => r.issue_id);
    return [...new Set(found)].slice(0, SHOWN);
  }, [sessionId, messages, runs, agent?.id]);
  const combine = useCallback((results: UseQueryResult<Issue>[]) => results.flatMap((r) => (r.data ? [r.data] : [])), []);
  const issues = useQueries({ queries: ids.map((id) => issueDetailOptions(wsId, id)), combine });
  if (issues.length === 0) return null;
  return (
    <BlockFrame block={block} title={t(($) => $.block.tasks)} icon={ListChecks}>
      {issues.map((issue) => (
        <AppLink key={issue.id} href={paths.issueDetail(issueRouteRef(issue))} className={ROW_BUTTON}>
          <StateDot tone={issue.status_category === "done" ? "success" : "muted"} />
          <span className="min-w-0 flex-1 truncate">{issue.title}</span>
          <span className="shrink-0 text-muted-foreground">{statusLabel(issue.status)}</span>
        </AppLink>
      ))}
    </BlockFrame>
  );
}
