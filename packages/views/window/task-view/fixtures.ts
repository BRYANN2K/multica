/**
 * A synthetic workspace behind the task views, for their tests and the capture
 * harness (`apps/desktop/test/task-view-harness`). Not part of the app.
 */

import { NO_ISSUE_VERSION, NO_LINKS, NO_VERSIONS } from "@multica/core/delivery/client";

export const WS = "ws-fixture";
const AT = "2027-01-01T09:00:00Z";
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

export interface FixtureStep {
  key: string;
  name: string;
  icon?: string;
  view?: string;
  max_returns?: number;
  /** The person reading holds this step. */
  mine?: boolean;
  category?: string;
  /** Where the step returns work to. */
  back?: string;
  /** The lanes that go through it; every one without it. */
  lanes?: string[];
  next?: string;
  handler?: { type: string; id: string | null };
}

export interface FixtureOptions {
  /** The steps of the studio the task is in. */
  steps?: FixtureStep[];
  /** The step the task is on. */
  status?: string;
  role?: "owner" | "member" | "guest";
  title?: string;
  description?: string;
  pull?: "open" | "merged" | "closed" | "draft" | null;
  running?: boolean;
  runs?: boolean;
  environments?: boolean;
  verdicts?: boolean;
  /** Results of criteria other than the usual ones. */
  results?: { criterion: string; result: string }[];
  /** Tried beyond the criteria, on the step the task is on unless said otherwise. */
  cases?: { criterion: string; kind?: string; result?: string; note?: string; blocking?: boolean; status_key?: string }[];
  /** What its repository declares of the environment. */
  declared?: { alone?: boolean; data?: string; expires_at?: string };
  /** The free fields the workflow passes on. */
  contractFields?: { key: string; name: string; source?: string }[];
  children?: boolean;
  pipeline?: boolean;
  agentNames?: string[];
  lane?: string;
  /** The lanes of every studio, the first being the default. */
  lanes?: string[];
  /** The automation that opened the task. */
  foundBy?: string;
  /** How serious it said the finding is. */
  foundSeverity?: string;
  /** The ways a task of this studio can begin. */
  startingPoints?: unknown[];
  metadata?: Record<string, string>;
  /** Optional design canvas URL linked to the project. */
  canvasUrl?: string | null;
  /** The file of the repository that holds the design rules, and what the pull request adds to it. */
  designFile?: string;
  designPatch?: string;
  repository?: boolean;
  studios?: { key: string; name: string; icon: string; color: string; steps: FixtureStep[] }[];
}

export const STEPS: FixtureStep[] = [
  { key: "shape", name: "Shape", icon: "feather" },
  { key: "in_progress", name: "Assemble", icon: "hammer", view: "changes" },
  { key: "prove", name: "Prove", icon: "list-checks", view: "criteria", max_returns: 5 },
  { key: "try", name: "Try it", icon: "box", view: "preview" },
  { key: "in_review", name: "Read over", icon: "eye", view: "review" },
  { key: "ship", name: "Send out", icon: "rocket", view: "release" },
];

export const CRITERIA = `A confirmed order offers to start the next one when work remains.

## Criteria

| AC | Criterion |
| --- | --- |
| AC-1 | A confirmed order offers to create the follow-up. |
| AC-2 | The follow-up keeps the customer, the place and the device. |
| AC-3 | An order not yet confirmed offers nothing. |
| AC-4 | Everything works from the keyboard. |`;

const PROOFS = `| AC | Proof | Redo |
| --- | --- | --- |
| AC-1 | Test and screenshot | Confirm order 12, then read the banner |
| AC-2 | Test | Open the follow-up and compare |
| AC-3 | Unit test | |`;

const VERDICTS = [
  { criterion: "AC-1", result: "pass", position: 0 },
  { criterion: "AC-2", result: "pass", position: 1 },
  { criterion: "AC-3", result: "fail", position: 2 },
];

const PATCH = `@@ -41,10 +41,18 @@ func CreateFollowUp(ctx context.Context, order Order) (Request, error) {
 func CreateFollowUp(ctx context.Context, order Order) (Request, error) {
   // An order nobody confirmed never gets a follow-up.
+  if order.State != Confirmed {
+    return Request{}, ErrNotConfirmed
+  }
+  next := Request{
+    Customer: order.Customer,
+    Place:    order.Place,
+    Origin:   order.ID,
+  }
-  return Request{}, nil
+  return save(ctx, next)
 }`;

const FILES = [
  { filename: "core/followup.go", additions: 64, deletions: 0, status: "modified", patch: PATCH },
  { filename: "core/followup_test.go", additions: 41, deletions: 0, status: "added", patch: "@@ -0,0 +1,2 @@\n+func TestNotConfirmed(t *testing.T) {\n+}" },
  { filename: "ui/OrderActions.tsx", additions: 22, deletions: 3, status: "modified", patch: "@@ -1,3 +1,3 @@\n <Actions>\n-  <Button disabled>Next</Button>\n+  <Button onClick={next}>Next</Button>\n </Actions>" },
  { filename: "locales/en.json", additions: 2, deletions: 0, status: "modified", patch: "@@ -1 +1,3 @@\n {\n+  \"next\": \"Create the follow-up\",\n }" },
];

const workflowOf = (id: string, name: string, steps: FixtureStep[], more: Record<string, unknown> = {}) => ({
  id,
  workspace_id: WS,
  name,
  description: "",
  is_default: false,
  owner_id: null,
  project_ids: [] as string[],
  created_at: AT,
  updated_at: AT,
  steps: steps.map((s) => ({
    status_key: s.key,
    handler: s.handler ?? (s.mine ? { type: "member", id: "me" } : { type: "agent", id: "agent-1" }),
    ...(s.lanes ? { lane_keys: s.lanes } : {}),
    ...(s.next ? { next_status_key: s.next } : {}),
    instructions: "",
    ...(s.view !== undefined ? { view: s.view } : {}),
    ...(s.back ? { back_status_key: s.back } : {}),
    ...(s.max_returns ? { max_returns: s.max_returns } : {}),
    ...(s.back ? { back_status_key: s.back } : {}),
  })),
  ...more,
});

const statusOf = (s: FixtureStep, i: number) => ({
  id: s.key,
  workspace_id: WS,
  key: s.key,
  name: s.name,
  description: "",
  category: s.category ?? "started",
  color: "#3b82f6",
  icon: s.icon ?? "hammer",
  is_system: false,
  position: i,
  archived_at: null,
});

export function fixtureData(options: FixtureOptions = {}) {
  const {
    steps = STEPS,
    status = steps[Math.min(1, steps.length - 1)]!.key,
    role = "owner",
    title = "Follow-up created from a confirmed order",
    description = CRITERIA,
    pull = "open",
    running = true,
    runs = true,
    environments = true,
    verdicts = true,
    children = true,
    pipeline = true,
    agentNames = ["Ada", "Blue"],
    lane,
    foundBy,
    foundSeverity,
    startingPoints = [],
    metadata = {},
  } = options;
  const studios = options.studios ?? [
    { key: "st-a", name: "Explore", icon: "compass", color: "#a855f7", steps: [{ key: "collect", name: "Collect" }, { key: "choose", name: "Choose" }] },
    { key: "st-b", name: "Compose", icon: "feather", color: "#ec4899", steps: [{ key: "draw", name: "Draw" }, { key: "agree", name: "Agree" }] },
    { key: "st-c", name: "Assemble", icon: "puzzle", color: "#3b82f6", steps },
    { key: "st-d", name: "Deliver", icon: "truck", color: "#22c55e", steps: [{ key: "pack", name: "Pack" }, { key: "send", name: "Send" }] },
  ];
  const current = studios.findIndex((s) => s.steps === steps);
  const workflows = [
    ...studios.map((s) => {
      const begins = s.steps === steps && startingPoints.length > 0;
      return workflowOf(`wf-${s.key}`, `${s.name} flow`, s.steps, {
        lanes: [
          ...(options.lanes ?? ["usual"]).map((key) => ({ key, name: key === "usual" ? "Usual" : key })),
          ...(begins ? [{ key: "short", name: "Short" }] : []),
        ],
        ...(begins ? { starting_points: startingPoints } : {}),
        ...(options.contractFields && s.steps === steps ? { contract_fields: options.contractFields } : {}),
      });
    }),
    workflowOf("wf-pipeline", "Pipeline", studios.map((s) => ({ key: s.key, name: s.name }))),
  ];
  const statuses = [...studios.flatMap((s) => s.steps), ...studios].map((s, i) => statusOf(s as FixtureStep, i));
  const project = {
    id: "project-1",
    workspace_id: WS,
    title: "Synthetic shop",
    description: null,
    icon: null,
    status: "in_progress",
    priority: "none",
    lead_type: null,
    lead_id: null,
    start_date: null,
    due_date: null,
    created_at: AT,
    updated_at: AT,
    issue_count: 3,
    done_count: 0,
    resource_count: 1,
    workflow_id: `wf-${studios[Math.max(current, 0)]!.key}`,
    pipeline_workflow_id: pipeline ? "wf-pipeline" : null,
  };
  const issue = {
    id: "issue-1",
    workspace_id: WS,
    number: 74,
    identifier: "ABC-74",
    title,
    description,
    status,
    priority: "high",
    assignee_type: "agent",
    assignee_id: "agent-1",
    creator_type: "member",
    creator_id: "me",
    parent_issue_id: "issue-0",
    project_id: project.id,
    position: 0,
    stage: null,
    start_date: null,
    due_date: null,
    lane_key: lane ?? null,
    revision: 3,
    metadata,
    ...(foundBy ? { autopilot_origin: { autopilot_id: "auto-1", autopilot_title: foundBy, trigger_source: "schedule", severity: foundSeverity } } : {}),
    labels: [],
    reactions: [],
    blocked_by: [],
    blocking: [],
    created_at: at(2000),
    updated_at: at(5),
  };
  const parent = { ...issue, id: "issue-0", number: 61, identifier: "ABC-61", title: "Follow-ups for confirmed orders", parent_issue_id: null, status: studios[1]?.steps[0]?.key ?? status, workflow_id: studios[1] ? `wf-${studios[1].key}` : null };
  const child = (n: number, name: string, done: boolean) => ({ ...issue, id: `child-${n}`, number: 80 + n, identifier: `ABC-${80 + n}`, title: name, parent_issue_id: issue.id, status: done ? "done" : "in_progress", status_category: done ? "done" : "started" });
  const task = {
    id: "0199aaaa-0000-7000-8000-000000000001",
    agent_id: "agent-1",
    runtime_id: "runtime-1",
    issue_id: issue.id,
    status: running ? "running" : "completed",
    priority: 0,
    dispatched_at: at(42),
    started_at: at(41),
    completed_at: running ? null : at(4),
    created_at: at(42),
    result: null,
    error: null,
  };
  const messages = [
    { task_id: task.id, seq: 1, type: "tool_use", tool: "Bash", call_id: "c1", input: { command: "go test ./core/..." }, created_at: at(3) },
    { task_id: task.id, seq: 2, type: "tool_result", tool: "Bash", call_id: "c1", output: "ok  core       1.84s\nok  core/followup  0.62s", created_at: at(3) },
    { task_id: task.id, seq: 3, type: "tool_use", tool: "Bash", call_id: "c2", input: { command: "pnpm test -- follow-up" }, created_at: at(2) },
    { task_id: task.id, seq: 4, type: "tool_result", tool: "Bash", call_id: "c2", output: "✓ a confirmed order offers the follow-up\n… the follow-up keeps the customer and the place", created_at: at(1) },
  ];
  const runFile = (f: (typeof FILES)[number], i: number) => ({ id: `f${i}`, root_id: "r1", path: f.filename, change: f.status === "added" ? "added" : "modified", before_bytes: 100, after_bytes: 200, before_mode: "100644", after_mode: "100644", binary: false, body_status: "available", reason: "", insertions: f.additions, deletions: f.deletions });
  const timeline = [
    { type: "activity", id: "a1", actor_type: "agent", actor_id: "agent-1", action: "status_changed", details: { from: "shape", to: status }, created_at: at(41) },
    { type: "activity", id: "a2", actor_type: "member", actor_id: "me", action: "created", details: {}, created_at: at(2000) },
    ...(verdicts
      ? [
          { type: "comment", id: "c-proof", actor_type: "agent", actor_id: "agent-1", content: PROOFS, parent_id: null, comment_type: "comment", created_at: at(30), updated_at: at(30), reactions: [], attachments: [] },
          { type: "comment", id: "c-choice", actor_type: "agent", actor_id: "agent-1", content: "## Choices\nThe banner says \u201cReady to confirm\u201d instead of \u201cConfirmed\u201d.", parent_id: null, comment_type: "comment", created_at: at(20), updated_at: at(20), reactions: [], attachments: [] },
        ]
      : []),
  ];
  const pr = pull
    ? {
        id: "pr-1",
        workspace_id: WS,
        provider: "github",
        repo_owner: "example",
        repo_name: "shop",
        number: 318,
        title: "Offer the follow-up on a confirmed order",
        state: pull,
        html_url: "https://example.com/example/shop/pull/318",
        branch: "abc-74",
        author_login: "example",
        author_avatar_url: null,
        merged_at: null,
        closed_at: null,
        pr_created_at: at(60),
        pr_updated_at: at(5),
        mergeable: "mergeable",
        checks_total: 4,
        checks_passed: 4,
        checks_failed: 0,
        checks_running: 0,
        snapshot_available: true,
        additions: 129,
        deletions: 3,
        changed_files: FILES.length,
        diff_head_sha: "a".repeat(40),
      }
    : null;
  const env = {
    id: "env-1",
    task_id: task.id,
    agent_id: "agent-1",
    runtime_id: "runtime-1",
    name: "web",
    label: "preview of abc-74",
    kind: "web",
    url: "https://preview.example.com/",
    repo: "example/shop",
    source: "config",
    state: "running",
    detail: "",
    excerpt: "",
    local_key: "",
    controllable: true,
    can_control: true,
    started_at: at(12),
    ended_at: null,
    last_seen_at: at(1),
    expires_at: null,
    ...options.declared,
    origin: null,
    pending_action: null,
    last_action: null,
  };
  return {
    options: { ...options, role, status },
    issue,
    parent,
    workflows,
    statuses,
    studios,
    project,
    children: children ? [child(1, "The rule and its tests", true), child(2, "The button and its states", false)] : [],
    task: runs ? task : null,
    messages,
    runFiles: FILES.map(runFile),
    files: options.designPatch
      ? [
          ...FILES,
          {
            filename: options.designFile ?? "DESIGN.md",
            additions: options.designPatch.split("\n").filter((line) => line.startsWith("+")).length,
            deletions: options.designPatch.split("\n").filter((line) => line.startsWith("-")).length,
            status: "modified",
            patch: options.designPatch,
          },
        ]
      : FILES,
    timeline,
    cases: (options.cases ?? []).map((c, i) => ({
      id: `case-${i}`, kind: "case", result: "unknown", note: "", blocking: false, status_key: status, position: i, author_type: "agent", author_id: "agent-2", ...c,
    })),
    verdicts: verdicts ? (options.results ?? VERDICTS).map((v) => ({ ...v, note: "", updated_at: "2026-09-01T10:00:00Z", author_type: "agent", author_id: "agent-2" })) : [],
    pr,
    env: environments ? env : null,
    agents: agentNames.map((name, i) => ({ id: `agent-${i + 1}`, name, workspace_id: WS, avatar_url: null, archived_at: null, runtime_id: "runtime-1" })),
    members: [{ id: "m1", user_id: "me", workspace_id: WS, role, name: "Sam", email: "sam@example.com", avatar_url: null, created_at: AT }],
  };
}

export type Fixture = ReturnType<typeof fixtureData>;

/**
 * The API the views read, answered from the fixture. A call it does not know
 * answers with nothing, and is kept in `unknown` for whoever is debugging.
 */
export function fixtureApi(data: Fixture, overrides: Record<string, (...args: never[]) => unknown> = {}) {
  const unknown = new Set<string>();
  const byId = (id: string) =>
    [data.issue, data.parent, ...data.children].find((i) => i.id === id || i.identifier === id) ?? data.issue;
  const known: Record<string, (...args: never[]) => unknown> = {
    getIssue: (id: string) => byId(id),
    listIssues: () => ({ issues: [data.issue], total: 1 }),
    listIssueWorkflows: () => ({ workflows: data.workflows }),
    listIssueStatuses: () => ({ statuses: data.statuses, categories: ["unstarted", "started", "done", "closed"], total: data.statuses.length }),
    listProjects: () => ({ projects: [data.project], total: 1 }),
    getProject: () => data.project,
    listProjectResources: () => {
      const resources: Record<string, unknown>[] = [
        { id: "res-1", project_id: data.project.id, position: 0, resource_type: "github_repo", resource_ref: { url: "https://github.com/example/shop", ...(data.options.designFile ? { design_file: data.options.designFile } : {}) } },
      ].slice(data.options.repository === false ? 1 : 0);
      if (data.options.canvasUrl) {
        resources.push({
          id: "res-canvas-1",
          project_id: data.project.id,
          position: 1,
          resource_type: "design_canvas",
          label: "Studio Canvas",
          resource_ref: { url: data.options.canvasUrl },
        });
      }
      return { resources, total: resources.length };
    },
    listMembers: () => data.members,
    listAgents: () => data.agents,
    listAgentNames: () => data.agents,
    listSquads: () => [],
    listWorkspaces: () => [{ id: WS, name: "Synthetic", slug: "synthetic" }],
    listRuntimes: () => [{ id: "runtime-1", name: "Build machine", status: "online", runtime_mode: "local", daemon_id: "d1", workspace_id: WS }],
    listTimeline: () => data.timeline,
    listAttachments: () => [],
    getIssueHandoffs: () => ({ ...NO_LINKS, supported: true }),
    getIssueVersion: () => NO_ISSUE_VERSION,
    getProjectVersions: () => NO_VERSIONS,
    listTasksByIssue: () => (data.task ? [data.task] : []),
    listTaskMessages: () => (data.task ? data.messages : []),
    listRunFileChanges: () => ({
      collectionId: "col-1",
      status: "ready",
      reason: "",
      scope: "registered_workdir_roots",
      roots: [{ id: "r1", label: "shop", kind: "git", coverage: "complete", reason: "" }],
      files: data.runFiles.map((f) => ({ ...f, rootId: f.root_id, bodyStatus: f.body_status, insertions: f.insertions, deletions: f.deletions })),
      filesTotal: data.runFiles.length,
      totalsComplete: true,
      nextCursor: null,
    }),
    getRunFileChangeBody: (_: string, fileId: string) => {
      const file = data.runFiles.find((f) => f.id === fileId)!;
      return {
        ...file,
        rootId: file.root_id,
        bodyStatus: "available",
        before: file.change === "added" ? null : "func CreateFollowUp(ctx context.Context, order Order) (Request, error) {\n  return Request{}, nil\n}\n",
        after: "func CreateFollowUp(ctx context.Context, order Order) (Request, error) {\n  // An order nobody confirmed never gets a follow-up.\n  if order.State != Confirmed {\n    return Request{}, ErrNotConfirmed\n  }\n  return save(ctx, Request{Customer: order.Customer, Place: order.Place})\n}\n",
      };
    },
    listIssuePullRequests: () => ({ pull_requests: data.pr ? [data.pr] : [], auto_complete: null, auto_link: null }),
    listIssuePullRequestSummaries: () => ({}),
    listIssuePullRequestFiles: () => ({ base_sha: "b".repeat(40), base_ref: "dev", head_ref: "abc-74", files: data.files }),
    listIssueEnvironments: () => ({ environments: data.env ? [data.env] : [], configs: [], pending_starts: [], failed_starts: [] }),
    getIssueVerdicts: () => ({ supported: true, verdicts: data.verdicts, cases: data.cases }),
    getProjectPipeline: () => ({
      pipeline_workflow_id: data.project.pipeline_workflow_id,
      studios: data.project.pipeline_workflow_id
        ? data.studios.map((s) => ({ step_key: s.key, name: s.name, icon: s.icon, color: s.color, workflow_id: `wf-${s.key}`, workflow_name: `${s.name} flow`, by_state: {}, total: 1 }))
        : [],
    }),
    getIssueCardFacts: () => ({ facts: [], byId: new Map() }),
    listChildIssues: (id: string) => ({ issues: id === data.issue.id ? data.children : [] }),
    getChildIssueProgress: () => ({ progress: [] }),
    listProperties: () => ({ properties: [], total: 0 }),
    listIssueSubscribers: () => [],
    listIssueDuplicates: () => ({ duplicates: [] }),
    listIssueWakeups: () => [],
    listIssueSystemWakeups: () => [],
    listWorkspaceSystemWakeups: () => [],
    listQuickActions: () => ({ quick_actions: [] }),
    listIssueApps: () => ({ apps: [] }),
    listInbox: () => [],
    listArchivedInboxPage: () => ({ items: [], next_cursor: null }),
    listGitHubInstallations: () => ({ installations: [], configured: false }),
    getAgentTaskSnapshot: () => (data.task?.status === "running" ? [{ ...data.task, agent_id: "agent-2" }] : []),
    listRuntimeRateLimits: () => ({ rate_limits: {} }),
    getIssueRunFailures: () => [],
    markIssueRead: () => ({}),
    updateIssue: (id: string, patch: Record<string, unknown>) => Object.assign(byId(id), patch),
    ...overrides,
  };
  const api = new Proxy(known, {
    get(target, prop) {
      if (typeof prop !== "string" || prop === "then") return undefined;
      const call = target[prop];
      if (call) return (...args: never[]) => Promise.resolve().then(() => call(...args));
      return () => {
        unknown.add(prop);
        return Promise.resolve(prop.startsWith("list") ? [] : {});
      };
    },
  });
  return Object.assign(api, { unknown });
}
