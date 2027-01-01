/**
 * Synthetic tasks for the harness and the tests: every name, id and text here
 * is made up.
 */
import type {
  Agent,
  AgentTask,
  Issue,
  IssueStatusEntry,
  IssueVerdict,
  IssueWorkflow,
  MemberWithUser,
  QuickAction,
  Squad,
  TaskMessagePayload,
  TimelineEntry,
} from "@multica/core/types";

export const IDS = {
  workspace: "00000000-0000-4000-8000-000000000001",
  me: "00000000-0000-4000-8000-0000000000a1",
  other: "00000000-0000-4000-8000-0000000000a2",
  atlas: "00000000-0000-4000-8000-0000000000b1",
  nova: "00000000-0000-4000-8000-0000000000b2",
  vector: "00000000-0000-4000-8000-0000000000b3",
  issue: "00000000-0000-4000-8000-0000000000c1",
  project: "00000000-0000-4000-8000-0000000000d1",
  workflow: "00000000-0000-4000-8000-0000000000e1",
  runtime: "00000000-0000-4000-8000-0000000000f1",
} as const;

export interface Scenario {
  issue: Issue;
  timeline: TimelineEntry[];
  tasks: AgentTask[];
  messages: Record<string, TaskMessagePayload[]>;
  agents: Agent[];
  members: MemberWithUser[];
  squads: Squad[];
  statuses: IssueStatusEntry[];
  workflow: IssueWorkflow;
  verdicts: IssueVerdict[];
  quickActions: QuickAction[];
}

/** Run ids are UUIDs: the app asks for no log under any other. */
export const runId = (n: number) => `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`;
export const RUNS = { contract: runId(1), implement: runId(2), impl: runId(3), smoke: runId(4), review: runId(5), question: runId(6) } as const;

const BASE = Date.parse("2026-03-02T09:00:00Z");
/** Minutes after the scenario's start. */
export const at = (minutes: number, seconds = 0) => new Date(BASE + minutes * 60_000 + seconds * 1000).toISOString();

export function agent(id: string, name: string, over: Partial<Agent> = {}): Agent {
  return {
    id,
    workspace_id: IDS.workspace,
    runtime_id: IDS.runtime,
    name,
    description: "",
    avatar_url: null,
    runtime_mode: "local",
    runtime_config: {},
    custom_args: [],
    visibility: "workspace",
    status: "idle",
    max_concurrent_tasks: 1,
    model: "sample-model",
    owner_id: IDS.me,
    skills: [],
    created_at: at(0),
    updated_at: at(0),
    archived_at: null,
    ...over,
  } as Agent;
}

export function member(userId: string, name: string, role: MemberWithUser["role"] = "member"): MemberWithUser {
  return { id: `m-${userId}`, workspace_id: IDS.workspace, user_id: userId, role, created_at: at(0), name, email: `${name.toLowerCase()}@example.com`, avatar_url: null };
}

export const STEPS = [
  { key: "contract", name: "Contract", handler: { type: "agent", id: IDS.atlas } },
  { key: "contract_review", name: "Contract review", handler: { type: "member", id: IDS.me } },
  { key: "implement", name: "Implement", handler: { type: "agent", id: IDS.nova } },
  { key: "smoke_test", name: "Smoke test", handler: { type: "agent", id: IDS.vector } },
  { key: "code_review", name: "Code review", handler: { type: "member", id: IDS.me } },
  { key: "done", name: "Done", handler: { type: "none" } },
] as const;

export const STATUSES: IssueStatusEntry[] = STEPS.filter((step) => step.key !== "done").map((step, position) => ({
  id: `status-${step.key}`,
  workspace_id: IDS.workspace,
  key: step.key,
  name: step.name,
  description: "",
  icon: "",
  color: "#3b82f6",
  category: "started",
  position,
  is_system: false,
  archived: false,
  created_at: at(0),
  updated_at: at(0),
})) as unknown as IssueStatusEntry[];

export const WORKFLOW: IssueWorkflow = {
  id: IDS.workflow,
  workspace_id: IDS.workspace,
  name: "Sample delivery",
  description: "",
  is_default: true,
  owner_id: null,
  steps: STEPS.map((step) => ({ status_key: step.key, handler: step.handler, instructions: "", ...(step.key === "code_review" ? { back_status_key: "implement" } : {}) })),
  project_ids: [IDS.project],
  created_at: at(0),
  updated_at: at(0),
};

export function issue(over: Partial<Issue> = {}): Issue {
  return {
    id: IDS.issue,
    workspace_id: IDS.workspace,
    number: 7,
    identifier: "DEM-7",
    title: "Remind a reader before a hold expires",
    description: "A day before a hold expires, send one reminder that names the book and the desk.",
    status: "implement",
    status_category: "started",
    priority: "high",
    assignee_type: "agent",
    assignee_id: IDS.nova,
    creator_type: "member",
    creator_id: IDS.me,
    parent_issue_id: null,
    project_id: IDS.project,
    position: 0,
    stage: null,
    start_date: null,
    due_date: null,
    labels: [],
    metadata: {},
    reactions: [],
    created_at: at(0),
    updated_at: at(60),
    ...over,
  } as Issue;
}

export function comment(id: string, author: { type: string; id: string }, content: string, createdAt: string, over: Partial<TimelineEntry> = {}): TimelineEntry {
  return {
    type: "comment",
    id,
    actor_type: author.type,
    actor_id: author.id,
    content,
    parent_id: null,
    comment_type: "comment",
    reactions: [],
    attachments: [],
    created_at: createdAt,
    updated_at: createdAt,
    revision: 1,
    ...over,
  };
}

export function activity(id: string, action: string, createdAt: string, details: Record<string, unknown>, actor = { type: "member", id: IDS.me as string }): TimelineEntry {
  return { type: "activity", id, actor_type: actor.type, actor_id: actor.id, action, details, created_at: createdAt };
}

export function run(id: string, agentId: string, over: Partial<AgentTask> = {}): AgentTask {
  const created = over.created_at ?? at(1);
  return {
    id,
    agent_id: agentId,
    runtime_id: IDS.runtime,
    issue_id: IDS.issue,
    status: "completed",
    priority: 0,
    dispatched_at: created,
    started_at: created,
    completed_at: created,
    result: null,
    error: null,
    created_at: created,
    ...over,
  };
}

/** Tool calls of a run: `[tool, input, seconds]`; a null duration is still running. */
export function transcript(taskId: string, start: string, calls: [string, Record<string, unknown>, number | null][], said?: string): TaskMessagePayload[] {
  let clock = Date.parse(start);
  let seq = 0;
  const messages: TaskMessagePayload[] = [];
  const push = (over: Partial<TaskMessagePayload> & Pick<TaskMessagePayload, "type">) => {
    messages.push({ task_id: taskId, issue_id: IDS.issue, seq: ++seq, created_at: new Date(clock).toISOString(), ...over } as TaskMessagePayload);
  };
  for (const [tool, input, seconds] of calls) {
    push({ type: "tool_use", tool, input, call_id: `${taskId}-${seq}` });
    if (seconds === null) continue;
    clock += seconds * 1000;
    push({ type: "tool_result", tool, output: "ok", call_id: `${taskId}-${seq - 1}` });
  }
  if (said) push({ type: "text", content: said });
  return messages;
}

const transition = (id: string, from: string, to: string, minutes: number, handoff?: { type: string; id: string }) =>
  activity(id, "status_changed", at(minutes), { from, to, ...(handoff ? { handoff_to_type: handoff.type, handoff_to_id: handoff.id } : {}) });

function base(over: Partial<Scenario> = {}): Scenario {
  return {
    issue: issue(),
    timeline: [],
    tasks: [],
    messages: {},
    agents: [agent(IDS.atlas, "Atlas"), agent(IDS.nova, "Nova"), agent(IDS.vector, "Vector")],
    members: [member(IDS.me, "Robin", "owner"), member(IDS.other, "Sam")],
    squads: [],
    statuses: STATUSES,
    workflow: WORKFLOW,
    verdicts: [],
    quickActions: [
      { id: "qa-1", workspace_id: IDS.workspace, name: "Where are you?", description: "", prompt: "Where are you?", assignee_type: "", assignee_id: "", status: "active", position: 0 },
      { id: "qa-2", workspace_id: IDS.workspace, name: "Show the preview", description: "", prompt: "Show the preview", assignee_type: "", assignee_id: "", status: "active", position: 1 },
    ] as unknown as QuickAction[],
    ...over,
  };
}

const ME = { type: "member", id: IDS.me };
const ATLAS = { type: "agent", id: IDS.atlas };
const NOVA = { type: "agent", id: IDS.nova };
const VECTOR = { type: "agent", id: IDS.vector };

const history = (until: "implement" | "code_review") => [
  activity("act-created", "created", at(0), {}),
  transition("act-1", "todo", "contract", 0, ATLAS),
  transition("act-2", "contract", "contract_review", 6, ME),
  transition("act-3", "contract_review", "implement", 8, NOVA),
  ...(until === "code_review" ? [transition("act-4", "implement", "smoke_test", 49, VECTOR), transition("act-5", "smoke_test", "code_review", 52, ME)] : []),
];

const contract = comment("c-contract", ATLAS, "The contract is ready: one reminder for each hold, a day before it expires.", at(5), { source_task_id: RUNS.contract });
const contractRun = run(RUNS.contract, IDS.atlas, { created_at: at(0, 10), completed_at: at(5) });

/** An agent holds the step and is working on it. */
export function working(): Scenario {
  const live = run(RUNS.implement, IDS.nova, { status: "running", created_at: at(8, 5), completed_at: null, supplement_capability: "task-supplement-v1", can_supplement: true });
  return base({
    timeline: [...history("implement"), contract],
    tasks: [contractRun, live],
    messages: {
      [RUNS.contract]: transcript(RUNS.contract, at(0, 10), [["read_file", { path: "docs/holds.md" }, 9]]),
      [RUNS.implement]: transcript(
        RUNS.implement,
        at(8, 5),
        [
          ["edit_file", { path: "holds/reminder.go" }, 72],
          ["edit_file", { path: "HoldCard.tsx" }, 34],
          ["shell", { command: "go test ./holds/..." }, null],
        ],
        "The reminder is scheduled and covered by a test. I am checking the card before I hand it over.",
      ),
    },
  });
}

/** The step waits for the person reading. */
export function review(): Scenario {
  const done = (id: string, agentId: string, start: number, end: number) => run(id, agentId, { created_at: at(start), completed_at: at(end) });
  const opened = done(RUNS.review, IDS.atlas, 52, 53);
  return base({
    issue: issue({ status: "code_review", assignee_type: "member", assignee_id: IDS.me }),
    timeline: [
      ...history("code_review"),
      contract,
      comment("c-impl", NOVA, "Done. The reminder names the book and the desk.", at(48), { source_task_id: RUNS.impl }),
      comment("c-smoke", VECTOR, "The card works from one end to the other.", at(51), { source_task_id: RUNS.smoke }),
      comment("c-review", ATLAS, "All checks pass. I decided one thing on my own: the reminder leaves at nine in the morning.", at(53), { source_task_id: RUNS.review }),
    ],
    tasks: [contractRun, done(RUNS.impl, IDS.nova, 8, 48), done(RUNS.smoke, IDS.vector, 49, 51), opened],
    messages: {
      [RUNS.review]: transcript(RUNS.review, at(52), [["shell", { command: "gh pr create --draft" }, 6]]),
    },
  });
}

/** The agent asks questions with choices and waits. */
export function asking(): Scenario {
  return base({
    issue: issue({ status: "contract", assignee_type: "agent", assignee_id: IDS.atlas, title: "Renew an overdue loan" }),
    timeline: [
      activity("act-created", "created", at(0), {}),
      transition("act-1", "todo", "contract", 0, ATLAS),
      comment("c-ask-me", ME, "An overdue loan should renew itself when the reader opens it.", at(1)),
      comment("c-question", ATLAS, "I would not renew it on opening: another reader may be waiting for the book. A button should renew it, after it has checked the queue.\n\nThe queue is already recorded. Only that check is missing.", at(3), {
        source_task_id: RUNS.question,
        question: {
          text: "I would not renew it on opening: another reader may be waiting for the book. A button should renew it, after it has checked the queue.\n\nThe queue is already recorded. Only that check is missing.",
          questions: [
            { id: "q1", type: "single", title: "Renew with a button rather than on opening? I recommend yes.", allow_other: true, options: [{ id: "yes", label: "Yes, a button", recommended: true }, { id: "no", label: "No, on opening" }] },
            { id: "q2", type: "single", title: "Refuse a renewal while someone waits? I recommend yes.", allow_other: false, options: [{ id: "sim", label: "Yes, refuse it", recommended: true }, { id: "wait", label: "No, allow one" }] },
          ],
        },
      }),
    ],
    tasks: [run(RUNS.question, IDS.atlas, { created_at: at(1, 5), completed_at: at(2, 53) })],
    messages: {
      [RUNS.question]: transcript(RUNS.question, at(1, 5), [
        ["web_fetch", { url: "https://docs.example.com/loan-rules" }, 9],
        ["read_file", { path: "docs/loans.md" }, 4],
        ["read_file", { path: "loans/renew.go" }, 21],
      ]),
    },
  });
}

/** An agent checks the criteria: its verdicts read in the thread. */
export function checking(): Scenario {
  const live = run(RUNS.smoke, IDS.vector, { status: "running", created_at: at(52), completed_at: null });
  const verdict = (id: string, criterion: string, result: IssueVerdict["result"]): IssueVerdict => ({
    id, issue_id: IDS.issue, criterion, position: 0, result, note: "", status_key: "smoke_test",
    author_type: "agent", author_id: IDS.vector, failures: 0, updated_at: at(53),
  });
  return base({
    issue: issue({ status: "smoke_test", assignee_type: "agent", assignee_id: IDS.vector }),
    timeline: [...history("implement"), contract, transition("act-4", "implement", "smoke_test", 49, VECTOR)],
    tasks: [contractRun, live],
    messages: {
      [RUNS.smoke]: transcript(
        RUNS.smoke,
        at(52),
        [["shell", { command: "check AC-1 AC-2" }, 48], ["shell", { command: "check AC-3" }, null]],
        "AC-1 and AC-2 are proven. AC-3 runs across a clock change.",
      ),
    },
    verdicts: [verdict("v1", "AC-1 A hold gets one reminder only.", "pass"), verdict("v2", "AC-2 A cancelled hold gets none.", "pass")],
  });
}

/** The person is asked to release: one way forward, none back. */
export function release(): Scenario {
  const done = run(RUNS.review, IDS.atlas, { created_at: at(52), completed_at: at(53) });
  return base({
    issue: issue({ status: "code_review", assignee_type: "member", assignee_id: IDS.me, title: "Weekly release" }),
    workflow: { ...WORKFLOW, steps: WORKFLOW.steps.map((step) => (step.status_key === "code_review" ? { ...step, back_status_key: undefined } : step)) },
    timeline: [
      activity("act-created", "created", at(0), {}),
      transition("act-1", "todo", "contract", 0, ATLAS),
      transition("act-2", "contract", "code_review", 7, ME),
      comment("c-release", ATLAS, "The build is tagged and the notes are written. No migration is waiting.", at(53), { source_task_id: RUNS.review }),
    ],
    tasks: [done],
    messages: { [RUNS.review]: transcript(RUNS.review, at(52), [["read_file", { path: "release/notes.md" }, 52]]) },
  });
}

/** A long task: many messages and runs over many returns. */
export function long(comments = 1000, runs = 200): Scenario {
  const timeline: TimelineEntry[] = [activity("act-created", "created", at(0), {}), transition("act-1", "todo", "implement", 0, NOVA)];
  const tasks: AgentTask[] = [];
  const messages: Scenario["messages"] = {};
  const every = Math.max(1, Math.floor(comments / Math.max(1, runs)));
  for (let i = 0; i < comments; i++) {
    const minute = 2 + i;
    const answers = i % every === 0 && tasks.length < runs;
    if (answers) {
      const id = runId(100 + tasks.length);
      tasks.push(run(id, IDS.nova, { created_at: at(minute - 1), completed_at: at(minute) }));
      messages[id] = transcript(id, at(minute - 1), [["read_file", { path: `src/part_${tasks.length}.go` }, 3]]);
      timeline.push(comment(`c-${i}`, NOVA, `Answer ${i}: the part ${tasks.length} is read and changed.`, at(minute), { source_task_id: id }));
    } else {
      timeline.push(comment(`c-${i}`, i % 3 === 0 ? { type: "member", id: IDS.other } : ME, `Message ${i} about the loan screen.`, at(minute)));
    }
    if (i % 100 === 49) {
      timeline.push(transition(`act-back-${i}`, "implement", "smoke_test", minute + 0.2, VECTOR), transition(`act-again-${i}`, "smoke_test", "implement", minute + 0.4, NOVA));
    }
  }
  return base({ timeline, tasks, messages });
}

export const SCENARIOS = { working, checking, review, release, asking, long } as const;
