// The project an agent is working for right now, from what the app already
// read: what it opens belongs there, not to what is on screen.

import type { QueryClient } from "@tanstack/react-query";
import { agentTaskSnapshotOptions } from "@multica/core/agents";
import { chatSessionsOptions } from "@multica/core/chat/queries";
import { agentListOptions } from "@multica/core/workspace/queries";
import { openIssuesOptions } from "@multica/views/projects/plan";

/** Undefined when it cannot be told: its runs name no project, or several. */
export function agentProject(client: QueryClient, wsId: string, name: string): string | null | undefined {
  if (!wsId || !name) return undefined;
  const agent = client.getQueryData(agentListOptions(wsId).queryKey)?.find((candidate) => candidate.name === name);
  if (!agent) return undefined;
  const issues = client.getQueryData(openIssuesOptions(wsId).queryKey);
  const sessions = client.getQueryData(chatSessionsOptions(wsId).queryKey);
  const projects = new Set<string | null>();
  for (const task of client.getQueryData(agentTaskSnapshotOptions(wsId).queryKey) ?? []) {
    if (task.agent_id !== agent.id || task.status !== "running") continue;
    const about = task.issue_id
      ? issues?.find((issue) => issue.id === task.issue_id)
      : sessions?.find((session) => session.id === task.chat_session_id);
    if (about) projects.add(about.project_id ?? null);
  }
  return projects.size === 1 ? [...projects][0] : undefined;
}
