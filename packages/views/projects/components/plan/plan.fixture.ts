import type { QueryClient } from "@tanstack/react-query";
import { agentTaskSnapshotOptions } from "@multica/core/agents";
import { chatSessionsOptions } from "@multica/core/chat/queries";
import { githubKeys } from "@multica/core/github/queries";
import { inboxListOptions } from "@multica/core/inbox/queries";
import { issueStatusKeys } from "@multica/core/issue-statuses/queries";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows/queries";
import { issueKeys, issueTimelineOptions } from "@multica/core/issues/queries";
import { issueVerdictsOptions } from "@multica/core/factory/queries";
import { workspaceWaitingSummariesOptions } from "@multica/core/issues/wakeups";
import { projectListOptions } from "@multica/core/projects";
import { issueRunFailuresOptions } from "@multica/core/projects/plan-failures";
import { runtimeListOptions } from "@multica/core/runtimes/queries";
import { workspaceKeys } from "@multica/core/workspace/queries";
import { openIssuesOptions } from "./use-plan";

/** An invented shop, with a card in every state. Statuses have names of their own on purpose. */
export const WS = "ws";
export const ME = "me";
export const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const step = (status_key: string, handler: object, more: object = {}) => ({ status_key, handler, instructions: "", ...more });
const agent = (id: string) => ({ type: "agent", id });
const me = { type: "member", id: ME };
export const workflow = {
  id: "wf", workspace_id: WS, name: "Shop", is_default: true, project_ids: ["shop"],
  steps: [
    step("later", { type: "none" }), step("idea", agent("ada")), step("go", me), step("making", agent("kit"), { back_status_key: "stuck" }),
    step("check", agent("quinn")), step("read", me), step("stuck", me), step("live", { type: "none" }),
  ],
};
const status = (key: string, name: string, category: string, more: object = {}) =>
  ({ id: key, workspace_id: WS, key, name, category, color: "#888888", description: "", is_system: false, position: 0, archived_at: null, ...more });
const statuses = [
  status("later", "Later", "unstarted", { parks_agent: true }), status("idea", "Idea", "unstarted"), status("go", "Go", "started"),
  status("making", "Making", "started"), status("check", "Check", "started"), status("read", "Read", "started"),
  status("stuck", "Stuck", "started"), status("live", "Live", "done"),
];
export const agents = [["ada", "Ada", "mac"], ["kit", "Kit", "mac"], ["quinn", "Quinn", "server"]].map(([id, name, runtime_id]) => ({ id, name, runtime_id, archived_at: null }));
const runtime = (id: string, name: string, state = "online") =>
  ({ id, name: `Codex (${name})`, custom_name: null, provider: "codex", daemon_id: `d-${id}`, device_info: name, runtime_mode: "local", status: state, last_seen_at: ago(0), owner_id: ME, metadata: {} });

const card = (n: number, title: string, state: string, more: object = {}) => ({
  id: `c${n}`, number: n, identifier: `EX-${n}`, title: `Shop: ${title}`, status: state, project_id: "shop", parent_issue_id: null,
  assignee_type: "agent", assignee_id: "kit", updated_at: ago(240), last_activity_at: ago(240), created_at: ago(9000), blocked_by: [], blocked_count: 0, ...more,
});
const mine = { assignee_type: "member", assignee_id: ME };
const after = (...ns: number[]) => ({
  blocked_by: ns.map((n) => ({ id: `c${n}`, identifier: `EX-${n}`, title: `Shop: Cart, lot ${n - 11}`, status: n === 12 ? "live" : "making", via: "manual", closed: n === 12 })),
  blocked_count: ns.filter((n) => n !== 12).length,
});
const run = (id: string, n: number, agent_id: string, state: string, minutes: number, more: object = {}) => ({
  id, issue_id: `c${n}`, agent_id, runtime_id: agent_id === "quinn" ? "server" : "mac", status: state,
  created_at: ago(minutes + 1), started_at: ago(minutes), completed_at: null, ...more,
});

export function planData() {
  return {
    issues: [
      card(31, "Settings, on the left", "read", mine), card(32, "Groups, distances and guides", "read", mine),
      card(33, "Model menu", "check", { assignee_id: "quinn" }), card(34, "Read and write a ticket", "go", mine),
      card(13, "Cart, lot 2, read and follow comments", "making", after(12)), card(14, "Cart, lot 3, agents on the comments", "idea", after(13)),
      card(15, "Cart, lot 4, sketches on the phone", "idea", after(13)), card(16, "Cart, lot 5, two ideas", "idea", after(14, 15)),
      card(21, "Small repairs", "making"), card(22, "The agent goes on when the window is hidden", "making"),
      card(23, "Search by name", "making", { updated_at: ago(14), last_activity_at: ago(14) }), card(24, "Print a receipt", "check", { assignee_id: "quinn", updated_at: ago(22), last_activity_at: ago(22) }),
      card(41, "New look, what is left", "later", { assignee_type: null, assignee_id: null }), card(42, "Publish", "later", { assignee_type: null, assignee_id: null }),
    ],
    runs: [
      run("r1", 13, "kit", "running", 35), run("r2", 21, "kit", "running", 90), run("r3", 22, "kit", "running", 20),
      run("r4", 23, "kit", "completed", 40, { completed_at: ago(14) }),
    ],
    waits: [] as object[],
    workflow: structuredClone(workflow),
    failures: null as object[] | null,
    // What a person step has to read, by task.
    texts: { c34: "## Why\n\nPeople lose their cart." } as Record<string, string>,
    chats: [] as object[],
    inbox: [{ id: "n1", type: "agent_question", issue_id: "c33", archived: false, read: false, title: "", details: { comment_id: "q1" }, created_at: ago(60) }] as object[],
    pulls: {
      c31: [{ issue_id: "c31", id: "p1", number: 183, state: "open", title: "", repo_owner: "acme", repo_name: "shop", provider: "github", html_url: "" }],
      c32: [{ issue_id: "c32", id: "p2", number: 184, state: "open", title: "", repo_owner: "acme", repo_name: "shop", provider: "github", html_url: "" }],
    } as Record<string, object[]>,
    timelines: {
      c31: [{ type: "comment", id: "v1", actor_type: "agent", actor_id: "quinn", created_at: ago(50), content: "| AC | Verdict | Proof |\n|---|---|---|\n| AC-1 to AC-10 | Held | shots |" }],
      c32: [{ type: "comment", id: "v2", actor_type: "agent", actor_id: "quinn", created_at: ago(40), content: "| AC | Verdict | Proof |\n|---|---|---|\n| AC-1 to AC-7 | Held | shots |\n| AC-8 | Not proven | none |" }],
      c33: [{ type: "comment", id: "q1", actor_type: "agent", actor_id: "ada", created_at: ago(60), content: "Which names?", question: { questions: [{ id: "a", title: "Which names go first in the menu?", options: [{ id: "x", label: "The newest" }, { id: "y", label: "By provider" }] }] } }],
    } as Record<string, object[]>,
    runtimes: [runtime("mac", "studio"), runtime("server", "server-1")],
    activity: [
      ["read", 32, "check", "read", "agent", "quinn", 24], ["back", 13, "check", "making", "agent", "quinn", 42], ["agent", 24, "making", "check", "agent", "kit", 66],
      ["ready", 31, "check", "read", "agent", "quinn", 67], ["live", 12, "read", "live", "agent", "kit", 89], ["own", 34, "read", "go", "member", ME, 97],
    ].map(([id, n, from, to, actor_type, actor_id, minutes]) => ({
      id, action: "status_changed", issue_id: `c${n}`, issue_identifier: `EX-${n}`, details: { from, to }, actor_type, actor_id, created_at: ago(minutes as number),
    })) as object[],
  };
}
export type PlanData = ReturnType<typeof planData>;

/** Fills the cache the way the server would. */
export function seedPlan(qc: QueryClient, data: PlanData): void {
  const set = (queryKey: readonly unknown[], value: unknown) => qc.setQueryData(queryKey, value);
  set(openIssuesOptions(WS).queryKey, data.issues);
  set(agentTaskSnapshotOptions(WS).queryKey, data.runs);
  // Null stands for a server that does not tell the failed runs apart.
  set(issueRunFailuresOptions(WS).queryKey, { supported: data.failures !== null, tasks: data.failures ?? [] });
  set(chatSessionsOptions(WS).queryKey, data.chats);
  set(workspaceWaitingSummariesOptions(WS).queryKey, data.waits);
  set(inboxListOptions(WS).queryKey, data.inbox);
  set(githubKeys.pullRequestSummaries(WS), data.pulls);
  set(issueWorkflowListOptions(WS).queryKey, { workflows: [data.workflow], total: 1 });
  set(issueStatusKeys.list(WS), { statuses, categories: ["unstarted", "started", "done", "closed"], total: statuses.length });
  set(projectListOptions(WS).queryKey, { projects: [{ id: "shop", title: "Shop", icon: null, workflow_id: "wf" }], total: 1 });
  set(runtimeListOptions(WS).queryKey, data.runtimes);
  set(workspaceKeys.agents(WS), agents);
  set(workspaceKeys.squads(WS), []);
  set(workspaceKeys.members(WS), [{ id: "m", user_id: ME, role: "owner", name: "Me" }]);
  set(workspaceKeys.list(), [{ id: WS, slug: "acme", name: "Acme" }]);
  set([...issueKeys.tableAll(WS), "plan-log", "shop"], { entries: data.activity });
  for (const issue of data.issues) {
    set(issueKeys.detail(WS, issue.id), { ...issue, description: data.texts[issue.id] ?? "", metadata: {} });
    set(issueVerdictsOptions(WS, issue.id).queryKey, { verdicts: [], cases: [], supported: true });
    set(issueTimelineOptions(issue.id).queryKey, data.timelines[issue.id] ?? []);
  }
  for (const [id, pulls] of Object.entries(data.pulls)) {
    set(githubKeys.pullRequests(id), { pull_requests: pulls.map((p) => ({ ...p, snapshot_available: true, checks_total: 7, checks_passed: 7, checks_failed: 0, checks_running: 0 })) });
  }
}
