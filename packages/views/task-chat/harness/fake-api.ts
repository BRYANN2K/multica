/**
 * An ApiClient that answers from a scenario held in memory, and says on the
 * same events as the server. For the harness and the tests only.
 */
import type { ApiClient } from "@multica/core/api";
import type { WSEventType } from "@multica/core/types";
import type { Comment, TimelineEntry } from "@multica/core/types";
import { at, IDS, type Scenario } from "./fixtures";

type Handler = (payload: unknown) => void;

export function createBus() {
  const handlers = new Map<WSEventType, Set<Handler>>();
  return {
    subscribe(event: WSEventType, handler: Handler) {
      const set = handlers.get(event) ?? new Set();
      set.add(handler);
      handlers.set(event, set);
      return () => void set.delete(handler);
    },
    emit(event: WSEventType, payload: unknown) {
      for (const handler of handlers.get(event) ?? []) handler(payload);
    },
  };
}

export type Bus = ReturnType<typeof createBus>;

export function createFakeApi(scenario: Scenario) {
  let sent = 0;
  const calls: { name: string; args: unknown[] }[] = [];
  const workspace = {
    id: IDS.workspace,
    name: "Demo",
    slug: "demo",
    description: null,
    context: null,
    settings: {},
    repos: [],
    issue_prefix: "DEM",
    avatar_url: null,
    created_at: at(0),
    updated_at: at(0),
  };
  const project = { id: IDS.project, workspace_id: IDS.workspace, title: "Sample app", workflow_id: scenario.workflow.id, lead_type: null, lead_id: null };
  const asComment = (entry: TimelineEntry): Comment =>
    ({
      ...entry,
      issue_id: scenario.issue.id,
      author_type: entry.actor_type,
      author_id: entry.actor_id,
      type: entry.comment_type,
    }) as unknown as Comment;
  const answers: Record<string, (...args: never[]) => unknown> = {
    listWorkspaces: () => [workspace],
    getWorkspace: () => workspace,
    listMembers: () => scenario.members,
    listAgents: () => scenario.agents,
    listSquads: () => scenario.squads,
    listIssueStatuses: () => ({ statuses: scenario.statuses }),
    listIssueWorkflows: () => ({ workflows: [scenario.workflow], total: 1 }),
    getIssue: () => scenario.issue,
    listTimeline: () => scenario.timeline,
    listTasksByIssue: () => scenario.tasks,
    listTaskMessages: ((taskId: string) => scenario.messages[taskId] ?? []) as never,
    getIssueVerdicts: () => ({ verdicts: scenario.verdicts, supported: true }),
    getIssueCardFacts: () => ({ supported: true, facts: [] }),
    listQuickActions: () => ({ quick_actions: scenario.quickActions }),
    listIssueUnread: () => [],
    listInbox: () => [],
    listRuntimes: () => [{ id: IDS.runtime, workspace_id: IDS.workspace, name: "Sample machine", status: "online", provider: "claude", runtime_mode: "local", metadata: {}, owner_id: IDS.me, last_seen_at: at(0), created_at: at(0), updated_at: at(0), device_info: "", daemon_id: null, visibility: "workspace" }],
    listRuntimeRateLimits: () => ({ rate_limits: {} }),
    listProjects: () => ({ projects: [project], total: 1 }),
    getProject: () => project,
    previewCommentTriggers: ((_issueId: string, content: string, parentId?: string) => {
      const named = /mention:\/\/agent\/([\w-]+)/.exec(content)?.[1];
      const parent = scenario.timeline.find((entry) => entry.id === parentId);
      const id = named ?? (parent ? (parent.actor_type === "agent" ? parent.actor_id : null) : scenario.issue.assignee_type === "agent" ? scenario.issue.assignee_id : null);
      const found = scenario.agents.find((candidate) => candidate.id === id && !candidate.archived_at);
      return { agents: found ? [{ id: found.id, name: found.name, source: named ? "mention_agent" : "issue_assignee", reason: "" }] : [], blocked: [] };
    }) as never,
    createComment: ((issueId: string, content: string, type?: string, parentId?: string) => {
      const entry: TimelineEntry = {
        type: "comment",
        id: `sent-${++sent}`,
        actor_type: "member",
        actor_id: IDS.me,
        content,
        parent_id: parentId ?? null,
        comment_type: type ?? "comment",
        reactions: [],
        attachments: [],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        revision: 1,
      };
      scenario.timeline = [...scenario.timeline, entry];
      return { ...asComment(entry), issue_id: issueId, trigger_outcomes: [] };
    }) as never,
    updateIssue: ((_id: string, updates: Partial<Scenario["issue"]>) => {
      scenario.issue = { ...scenario.issue, ...updates };
      return scenario.issue;
    }) as never,
  };
  const api = new Proxy(
    {},
    {
      get(_target, name: string) {
        if (name === "then") return undefined;
        return async (...args: never[]) => {
          calls.push({ name, args });
          const answer = answers[name];
          return answer ? answer(...args) : [];
        };
      },
    },
  ) as unknown as ApiClient;
  return { api, answers, calls };
}
