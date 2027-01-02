/**
 * A synthetic workspace behind the Pipeline and Inbox pages, for their tests and
 * the capture harness (`apps/desktop/test/pages-harness`). Not part of the app.
 * Its names are whatever a workspace could call things.
 */

import type { AgentTask, ChatSession, InboxItem, Issue } from "@multica/core/types";
import type { TrainApi, TrainPlan, TrainRun } from "@multica/core/projects/train";
import { fixtureApi, fixtureData, WS } from "./task-view/fixtures";

const AT = "2026-12-01T09:00:00Z";
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

export interface StudioSpec {
  key: string;
  name: string;
  icon: string;
  color: string;
  /** [name, icon] of each step; "person" in third place makes it one a person holds. */
  steps: readonly (readonly [string, string, ("person" | "agent")?])[];
}

export const STUDIOS: readonly StudioSpec[] = [
  {
    key: "atelier-a",
    name: "Esquisse",
    icon: "compass",
    color: "#a855f7",
    steps: [["Écoute", "ear"], ["Tri", "list-filter"], ["Objections", "scale"], ["Croquis", "feather"], ["Pari", "target"], ["Rangement", "package"]],
  },
  {
    key: "atelier-b",
    name: "Maquette",
    icon: "feather",
    color: "#ec4899",
    steps: [["Brief", "book-open-text"], ["Variantes", "repeat"], ["Assemblage", "puzzle"], ["Essai", "eye"], ["Relecture à deux", "scan-line"], ["Notes", "book-open-text"], ["Remise", "mail", "person"]],
  },
  {
    key: "atelier-c",
    name: "Forge",
    icon: "hammer",
    color: "#0ea5e9",
    steps: [["Contrat", "stamp"], ["Accord", "check"], ["Frappe", "wrench"], ["Allumage", "flask-conical"], ["Recette", "gauge"], ["Blindage", "shield-check"], ["Secousses", "bug"], ["Aval", "check"], ["Bac à sable", "package", "person"], ["Regard", "eye", "person"], ["Fusion", "layers"], ["Retour sur soi", "feather"]],
  },
  {
    key: "atelier-d",
    name: "Envoi",
    icon: "rocket",
    color: "#22c55e",
    steps: [["Préparation", "map"], ["Répétition", "repeat"], ["Feu vert", "megaphone", "person"], ["Mise à flot", "rocket"], ["Guet", "radio-tower"], ["Bilan", "sparkles"]],
  },
];

const AGENTS = ["Ombre", "Brasier", "Lagune", "Nacre"];

export interface TaskSpec {
  number: number;
  title: string;
  /** Index of the studio, then of the step in it; -1 for the project's backlog. */
  studio: number;
  step: number;
  /** Which agent works on it; none for a person's step or an idle task. */
  agent?: number;
  lane?: string;
  project?: string;
  parent?: number;
}

export interface PagesOptions {
  studios?: readonly StudioSpec[];
  tasks?: readonly TaskSpec[];
  /** False for a project on its one workflow. */
  pipeline?: boolean;
  role?: "owner" | "member" | "guest";
  projectTitle?: string;
}

const stepKey = (studio: StudioSpec, i: number) => `${studio.key}-${i}`;
const issueId = (n: number) => `issue-${n}`;

/** Tasks spread over every studio, the further ones first. */
export function spread(count: number, studios: readonly StudioSpec[] = STUDIOS): TaskSpec[] {
  return Array.from({ length: count }, (_, i) => {
    const studio = i % studios.length;
    const step = (i * 7) % studios[studio]!.steps.length;
    return { number: 100 + i, title: `Tâche d’essai numéro ${i + 1} sur un sujet fictif`, studio, step, agent: i % 3 === 0 ? i % 4 : undefined };
  });
}

export const DEFAULT_TASKS: readonly TaskSpec[] = [
  { number: 61, title: "Corriger une commande en un geste", studio: 3, step: 4, parent: 40 },
  { number: 98, title: "Version du 2 du mois · 4 tâches", studio: 3, step: 2 },
  { number: 70, title: "Planning : tout déplacer au clavier", studio: 2, step: 11, agent: 0, parent: 40 },
  { number: 72, title: "L’assistant ne valide jamais seul", studio: 2, step: 9, parent: 41 },
  { number: 96, title: "Mettre à jour une bibliothèque vulnérable", studio: 2, step: 9 },
  { number: 68, title: "Filtrer le planning par technicien", studio: 2, step: 8, parent: 42 },
  { number: 71, title: "Rappel de visite la veille", studio: 2, step: 7, agent: 0 },
  { number: 75, title: "Signature du client sur tablette", studio: 2, step: 6, agent: 2, parent: 43 },
  { number: 77, title: "Accès du comptable, en lecture", studio: 2, step: 5, agent: 1 },
  { number: 92, title: "Audit : qui peut lire quoi", studio: 2, step: 5, agent: 1, lane: "breve" },
  { number: 73, title: "Deux bons pour la même visite", studio: 2, step: 4, agent: 1 },
  { number: 74, title: "Suite créée depuis un bon validé", studio: 2, step: 2, agent: 2 },
  { number: 86, title: "Export des heures du mois", studio: 2, step: 0, agent: 0 },
  { number: 83, title: "Facture : reste à payer visible partout", studio: 1, step: 6 },
  { number: 79, title: "Bon d’intervention : photo illisible", studio: 1, step: 1, agent: 0 },
  { number: 88, title: "Relances : choisir le ton par client", studio: 0, step: 4 },
  { number: 90, title: "Photos gardées dix ans", studio: 0, step: 2, agent: 3 },
  { number: 91, title: "Devis depuis le téléphone", studio: 1, step: 3, agent: 1 },
];

/** The finished tasks the open ones came from. */
const ORIGINS: readonly TaskSpec[] = [40, 41, 42, 43].map((number) => ({ number, title: `Origine ${number}`, studio: 1, step: 6 }));

export function pagesData(options: PagesOptions = {}) {
  const { studios = STUDIOS, tasks = DEFAULT_TASKS, pipeline = true, role = "owner", projectTitle = "Atelier fictif" } = options;
  const workflow = (id: string, name: string, steps: Record<string, unknown>[], more: Record<string, unknown> = {}) => ({
    id,
    workspace_id: WS,
    name,
    description: "",
    is_default: false,
    owner_id: null,
    project_ids: [] as string[],
    created_at: AT,
    updated_at: AT,
    steps,
    ...more,
  });
  const lanes = [
    { key: "longue", name: "Longue" },
    { key: "breve", name: "Brève" },
  ];
  const workflows = [
    ...studios.map((studio, s) =>
      workflow(
        `wf-${studio.key}`,
        `${studio.name} (flux)`,
        studio.steps.map(([, , holder], i) => ({
          status_key: stepKey(studio, i),
          handler: holder === "person" ? { type: "member", id: "me" } : { type: "agent", id: `agent-${(s + i) % AGENTS.length + 1}` },
          instructions: "",
          // A review goes back to where the work is made.
          ...(studio.key === "atelier-c" && i === 9 ? { back_status_key: stepKey(studio, 2) } : {}),
          // The short lane goes around every third step.
          ...(i % 3 === 1 ? { lane_keys: ["longue"] } : {}),
        })),
        { lanes, default_lane_key: "longue" },
      ),
    ),
    workflow("wf-pipeline", "Chaîne", studios.map((s) => ({ status_key: s.key, child_workflow_id: `wf-${s.key}`, handler: { type: "none" }, instructions: "" }))),
    workflow("wf-default", "Défaut", [{ status_key: "todo", handler: { type: "none" }, instructions: "" }], { is_default: true }),
  ];
  const status = (key: string, name: string, icon: string, color: string, position: number) => ({
    id: key,
    workspace_id: WS,
    key,
    name,
    description: "",
    category: "started",
    color,
    icon,
    is_system: false,
    position,
    archived_at: null,
  });
  const statuses = [
    ...studios.flatMap((studio) => studio.steps.map(([name, icon], i) => status(stepKey(studio, i), name, icon, studio.color, i))),
    ...studios.map((studio, i) => status(studio.key, studio.name, studio.icon, studio.color, 100 + i)),
  ];
  const project = (id: string, title: string) => ({
    id,
    workspace_id: WS,
    title,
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
    issue_count: tasks.length,
    done_count: 0,
    resource_count: 0,
    workflow_id: studios[0] ? `wf-${studios[0].key}` : null,
    pipeline_workflow_id: pipeline ? "wf-pipeline" : null,
    archived_at: null,
  });
  const projects = [project("project-1", projectTitle), project("project-2", "Autre projet fictif")];
  const issue = (spec: TaskSpec, done = false): Issue => {
    const studio = studios[spec.studio]!;
    const holder = studio.steps[spec.step]?.[2];
    const key = spec.step < 0 ? "backlog" : stepKey(studio, spec.step);
    return {
      id: issueId(spec.number),
      workspace_id: WS,
      number: spec.number,
      identifier: `ESS-${spec.number}`,
      title: spec.title,
      description: "Le texte de la tâche.",
      status: done ? "done" : key,
      status_category: done ? "done" : "started",
      priority: "none",
      assignee_type: holder === "person" ? "member" : spec.agent !== undefined ? "agent" : null,
      assignee_id: holder === "person" ? "me" : spec.agent !== undefined ? `agent-${spec.agent + 1}` : null,
      creator_type: "member",
      creator_id: "me",
      parent_issue_id: spec.parent ? issueId(spec.parent) : null,
      project_id: spec.project ?? "project-1",
      position: spec.number,
      stage: null,
      start_date: null,
      due_date: null,
      lane_key: spec.lane ?? null,
      workflow_id: `wf-${studio.key}`,
      metadata: {},
      properties: {},
      labels: [],
      reactions: [],
      blocked_by: [],
      created_at: ago(spec.number * 60),
      updated_at: ago(spec.number),
      last_activity_at: ago(spec.number),
    } as unknown as Issue;
  };
  const issues = tasks.map((spec) => issue(spec));
  const origins = pipeline && studios.length > 1 ? ORIGINS.map((spec) => issue(spec, true)) : [];
  return { options: { ...options, role }, studios, workflows, statuses, projects, issues, origins };
}

export type PagesData = ReturnType<typeof pagesData>;

export interface PagesState {
  issues: Issue[];
  inbox: InboxItem[];
  chats: ChatSession[];
  runs: AgentTask[];
  failures: AgentTask[];
  pulls: Record<string, unknown[]>;
}

const note = (id: string, type: string, issue: number | null, minutes: number, more: Partial<InboxItem> = {}): InboxItem =>
  ({
    id,
    workspace_id: WS,
    recipient_type: "member",
    recipient_id: "me",
    type,
    severity: "action_required",
    issue_id: issue ? issueId(issue) : null,
    issue_identifier: issue ? `ESS-${issue}` : undefined,
    title: "Un avis qui demande une action",
    body: null,
    read: false,
    archived: false,
    actor_type: "agent",
    actor_id: "agent-2",
    created_at: ago(minutes),
    details: {},
    ...more,
  }) as unknown as InboxItem;

const pull = (number: number) => ({
  id: `pr-${number}`,
  provider: "github",
  repo_owner: "example",
  repo_name: "atelier",
  number,
  title: `Proposition ${number}`,
  state: "open",
  html_url: `https://example.com/example/atelier/pull/${number}`,
  branch: "essai",
  author_login: "example",
  pr_created_at: ago(500),
  pr_updated_at: ago(100),
  mergeable: "mergeable",
  checks_total: 3,
  checks_passed: 3,
  checks_failed: 0,
  checks_running: 0,
  snapshot_available: true,
  additions: 86,
  deletions: 31,
  changed_files: 3,
});

/** One thing of each kind that waits for the person, and one of another project. */
export function pagesDecisions(data: PagesData): Partial<PagesState> {
  const other: Issue = {
    ...data.issues.find((i) => i.number === 98)!,
    id: issueId(200),
    number: 200,
    identifier: "AUT-200",
    title: "Décider pour l’autre projet",
    project_id: "project-2",
    last_activity_at: ago(900),
    updated_at: ago(900),
  };
  return {
    issues: [...data.issues, other],
    // Two tasks of one pull request are one thing to merge.
    pulls: { [issueId(72)]: [pull(12)], [issueId(96)]: [pull(12)] },
    inbox: [
      note("n-question", "agent_question", 75, 400, { title: "Faut-il garder la signature ?" }),
      note("n-held", "step_stalled", 73, 300, { details: { reason: "returns_limit" } }),
      note("n-notice", "review_requested", 74, 200, { title: "Relisez le plan avant envoi" }),
      // Only says something: never a decision.
      note("n-info", "new_comment", 79, 100, { severity: "info", title: "Un commentaire" }),
    ],
    failures: [
      {
        id: "0199aaaa-0000-7000-8000-000000000077",
        agent_id: "agent-2",
        runtime_id: "runtime-1",
        issue_id: issueId(77),
        status: "failed",
        priority: 0,
        dispatched_at: ago(620),
        started_at: ago(610),
        completed_at: ago(600),
        created_at: ago(620),
        result: null,
        error: "exit status 1",
        failure_reason: "agent_error",
      } as unknown as AgentTask,
    ],
    chats: [
      {
        id: "chat-1",
        workspace_id: WS,
        agent_id: "agent-3",
        creator_id: "me",
        title: "Le ton des relances",
        status: "active",
        waits_for_you: true,
        has_unread: true,
        created_at: ago(1000),
        updated_at: ago(30),
        last_message: { content: "Quel ton pour les relances ?", role: "assistant", created_at: ago(30) },
      } as unknown as ChatSession,
    ],
  };
}

/**
 * The API the pages read. `state` is what lives on the server: change it, tell
 * the query client, and the page follows as it does on a real event.
 */
export function pagesApi(data: PagesData, overrides: Record<string, (...args: never[]) => unknown> = {}, initial: Partial<PagesState> = {}) {
  const state: PagesState = { issues: data.issues, inbox: [], chats: [], runs: [], failures: [], pulls: {}, ...initial };
  const everything = () => [...state.issues, ...data.origins];
  const find = (id: string) => everything().find((i) => i.id === id || i.identifier === id);
  const list = (params: Record<string, unknown> = {}) => {
    const { ids, project_id: projectId, status_categories: categories, q, offset = 0, limit = 100 } = params as {
      ids?: string[];
      project_id?: string;
      status_categories?: string[];
      q?: string;
      offset?: number;
      limit?: number;
    };
    const found = everything().filter(
      (i) =>
        (!ids || ids.includes(i.id)) &&
        (!projectId || i.project_id === projectId) &&
        (!categories || categories.includes(i.status_category ?? "started")) &&
        (!q || i.title.toLowerCase().includes(q.toLowerCase())),
    );
    return { issues: found.slice(offset, offset + limit), total: found.length };
  };
  const base = fixtureData({ role: data.options.role });
  const known: Record<string, (...args: never[]) => unknown> = {
    listIssues: list,
    getIssue: (id: string) => {
      const issue = find(id);
      if (!issue) throw new Error("not found");
      return issue;
    },
    updateIssue: (id: string, patch: Record<string, unknown>) => {
      const next = { ...find(id)!, ...patch } as Issue;
      state.issues = state.issues.map((i) => (i.id === next.id ? next : i));
      return next;
    },
    listProjects: () => ({ projects: data.projects, total: data.projects.length }),
    getProject: (id: string) => data.projects.find((p) => p.id === id),
    listProjectResources: () => ({ resources: [], total: 0 }),
    listIssueWorkflows: () => ({ workflows: data.workflows }),
    listIssueStatuses: () => ({ statuses: data.statuses, categories: ["unstarted", "started", "done", "closed"], total: data.statuses.length }),
    listAgents: () => AGENTS.map((name, i) => ({ id: `agent-${i + 1}`, name, workspace_id: WS, avatar_url: null, archived_at: null, runtime_id: "runtime-1" })),
    listAgentNames: () => AGENTS.map((name, i) => ({ id: `agent-${i + 1}`, name })),
    getIssueCardFacts: (_: string, ids: string[]) => ({
      supported: true,
      facts: ids.map((id) => {
        const run = state.runs.find((r) => r.issue_id === id && r.status === "running");
        const held = state.inbox.find((item) => item.issue_id === id && item.type === "step_stalled" && !item.archived);
        return {
          issue_id: id,
          lane_key: null,
          hold: held ? { reason: "returns_limit", status_key: find(id)!.status, returns: 3, max_returns: 3, person_id: "me", since: held.created_at } : null,
          returns_since: null,
          question: null,
          pull_requests: null,
          verdicts: null,
          run: run ? { state: "working", agent_id: run.agent_id, since: run.created_at } : null,
          source_issue_id: null,
        };
      }),
    }),
    getProjectPipeline: () => ({
      pipeline_workflow_id: "wf-pipeline",
      studios: data.studios.map((s) => ({ step_key: s.key, name: s.name, icon: s.icon, color: s.color, workflow_id: `wf-${s.key}`, workflow_name: s.name, by_state: {}, total: 1 })),
    }),
    listInbox: () => state.inbox,
    archiveInbox: (id: string) => {
      state.inbox = state.inbox.map((item) => (item.id === id ? { ...item, archived: true } : item));
      return {};
    },
    unarchiveInbox: (id: string) => {
      state.inbox = state.inbox.map((item) => (item.id === id ? { ...item, archived: false } : item));
      return {};
    },
    listChatSessions: () => state.chats,
    getAgentTaskSnapshot: () => state.runs,
    getIssueRunFailures: () => ({ supported: true, tasks: state.failures }),
    listIssuePullRequestSummaries: () => ({
      pull_requests: Object.entries(state.pulls).flatMap(([id, pulls]) => pulls.map((pr) => ({ ...(pr as object), issue_id: id }))),
    }),
    listIssuePullRequests: (id: string) => ({ pull_requests: state.pulls[id] ?? [], auto_complete: null, auto_link: null }),
    listTimeline: () => [],
    // These tasks are checked in the tables of their comments.
    getIssueVerdicts: () => ({ supported: true, verdicts: [], cases: [] }),
    listTasksByIssue: () => [],
    listChatMessagesPage: () => ({ messages: [{ id: "msg-1", role: "assistant", content: "Quel ton pour les relances ?", created_at: ago(30), quick_actions: [] }], next_cursor: null }),
    listIssueEnvironments: () => ({ environments: [], configs: [], pending_starts: [], failed_starts: [] }),
    listIssueViews: () => [],
    getIssueViewPreference: () => ({ prefs: {}, updated_at: "" }),
    listPins: () => [],
    // What the surface's own layouts read; these pages draw from the open tasks.
    listIssueTableFacets: () => ({ facets: [] }),
    listIssueTableGroups: () => ({ groups: [], total: 0, next_cursor: null }),
    listIssueTableRows: () => ({ rows: [], total: 0, next_cursor: null }),
    getWorkingAgents: () => [],
    listWorkingAgents: () => [],
    listWorkspaceWaitingSummaries: () => [],
    listWorkspaceWakeupSummaries: () => [],
    ...overrides,
  };
  const api = fixtureApi(base, known);
  return { api, state };
}

/** A tester's word that every criterion is held: what a merge waits for. */
export const pagesAllHeld = () => [
  { type: "comment", id: "verdict-1", actor_type: "agent", actor_id: "agent-2", created_at: ago(90), content: "| AC | Verdict | Proof |\n|---|---|---|\n| AC-1 to AC-3 | Held | capture |" },
];

/** A merge train that always says yes, and keeps what it was asked. */
export function pagesTrain(): TrainApi & { started: TrainPlan[] } {
  const started: TrainPlan[] = [];
  return {
    started,
    plan: async ({ repo, projectId, cars }) => ({
      repo,
      projectId,
      target: "essai",
      targetSha: "e".repeat(40),
      squash: false,
      checks: ["construire", "essayer"],
      refusal: null,
      cars: cars.map(({ number, issueId: id }) => ({ number, issueId: id, title: `Proposition ${number}`, url: "", branch: "essai", head: "a".repeat(40), reason: null, joined: [] })),
    }),
    start: async (plan) => {
      started.push(plan);
      return { ...plan, id: "train-1", phase: "running" } as unknown as TrainRun;
    },
    stop: async () => {},
    list: async () => [],
    onChange: () => () => {},
  };
}

export const PAGES_WS = WS;
export const pagesIssueId = issueId;
export const pagesStepKey = stepKey;
