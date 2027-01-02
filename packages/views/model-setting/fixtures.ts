/**
 * A synthetic workspace behind the model screens, for their tests and the
 * capture harness (`apps/desktop/test/model-harness`). Not part of the app.
 * Steps, lanes, agents and models are named as a workspace might name them;
 * nothing reads them by name.
 */

import type { ModelRow, ModelSetting } from "@multica/core/types";
import { fixtureApi, fixtureData, WS } from "../window/task-view/fixtures";

export const WORKFLOW_ID = "wf-studio";

export interface ModelFixtureStep {
  key: string;
  name: string;
  icon?: string;
  /** Index of its agent; absent for a person. */
  agent?: number;
  /** Indexes of the lanes that skip it. */
  skip?: number[];
  code?: "write" | "check";
  zone?: number;
  model?: ModelSetting;
  /** By lane index. */
  lanes?: Record<number, ModelSetting>;
}

export interface ModelFixtureOptions {
  steps?: ModelFixtureStep[];
  lanes?: string[];
  zones?: string[];
  agents?: string[];
  /** The tools of the machine the agents run on. */
  tools?: string[];
  verify?: boolean;
  role?: "owner" | "member";
  /** The step the task is on. */
  status?: string;
  /** The task's own model on that step. */
  task?: ModelSetting;
  /** What the task's only run says about its model. */
  run?: Record<string, unknown>;
}

const row = (provider: string, model: string, thinking_level = ""): ModelRow => ({ provider, model, thinking_level });

export const setting = (
  first: ModelRow,
  fallbacks: ModelRow[] = [],
  on_exhausted: ModelSetting["on_exhausted"] = "wait",
): ModelSetting => ({ ...first, fallbacks, on_exhausted });

const LEVELS = [
  { value: "low", label: "Bas" },
  { value: "medium", label: "Moyen" },
  { value: "high", label: "Élevé" },
  { value: "max", label: "Max" },
];

/** What each tool of the machine reports. The last one has no effort. */
export const REPORTED: Record<string, { id: string; label: string; efforts: number }[]> = {
  claude: [
    { id: "atlas-large", label: "Atlas L", efforts: 4 },
    { id: "atlas-small", label: "Atlas S", efforts: 3 },
  ],
  codex: [{ id: "cobalt", label: "Cobalt 2", efforts: 4 }],
  antigravity: [{ id: "delta", label: "Delta", efforts: 3 }],
  vibe: [{ id: "ember", label: "Ember", efforts: 0 }],
};
const REMAINING: Record<string, number> = { claude: 48, codex: 70, antigravity: 12, vibe: 45 };

const OWN: { model: ModelRow; fallbacks: ModelRow[] }[] = [
  { model: row("claude", "atlas-large", "high"), fallbacks: [row("codex", "cobalt", "high")] },
  { model: row("codex", "cobalt", "high"), fallbacks: [row("claude", "atlas-small", "high"), row("vibe", "ember")] },
  { model: row("claude", "atlas-large", "high"), fallbacks: [row("codex", "cobalt", "high")] },
  { model: row("antigravity", "delta", "medium"), fallbacks: [row("claude", "atlas-small", "medium"), row("vibe", "ember")] },
];

const small = (...backups: ModelRow[]) => setting(row("claude", "atlas-small", "medium"), backups, "agent");
const light = setting(row("claude", "atlas-small", "low"), [row("vibe", "ember")], "agent");
const deep = setting(row("claude", "atlas-large", "max"), [], "ask");

const STEPS: ModelFixtureStep[] = [
  { key: "plan", name: "Cadrage", icon: "feather", agent: 0, zone: 0, lanes: { 0: small(row("vibe", "ember")), 2: deep } },
  { key: "agree", name: "Accord", icon: "stamp", zone: 0 },
  {
    key: "assemble", name: "Assemblage", icon: "hammer", agent: 1, skip: [4], code: "write", zone: 1,
    lanes: {
      0: small(row("codex", "cobalt", "medium"), row("vibe", "ember")),
      2: setting(row("claude", "atlas-large", "max"), [row("codex", "cobalt", "max")], "ask"),
      3: small(row("codex", "cobalt", "medium")),
    },
  },
  { key: "spin", name: "Premier tour", icon: "flame", agent: 2, skip: [4], code: "check", zone: 1, model: light },
  { key: "accept", name: "Recette", icon: "list-checks", agent: 2, skip: [4], code: "check", zone: 2 },
  { key: "lock", name: "Serrurerie", icon: "shield", agent: 2, skip: [0], code: "check", zone: 2, lanes: { 2: deep } },
  { key: "hunt", name: "Chasse", icon: "bug", agent: 3, skip: [0, 3], zone: 2 },
  { key: "sign", name: "Signature", icon: "check", agent: 0, zone: 2 },
  { key: "walk", name: "Tour à pied", icon: "box", agent: 3, skip: [0, 3, 4], zone: 3 },
  { key: "in_review", name: "Lecture", icon: "git-branch", zone: 3 },
  { key: "retro", name: "Bilan", icon: "graduation-cap", agent: 0, skip: [4], zone: 4, model: light },
];
const LANES = ["Rapide", "Courante", "Délicate", "Ménage", "Contrôle"];
const ZONES = ["Accord", "Atelier", "Preuve", "Lecture", "Suite"];
const ZONE_COLORS = ["#a78bfa", "#38bdf8", "#fbbf24", "#34d399", "#f472b6"];
const AGENTS = ["Nora", "Tamsin", "Igor", "Ravi"];

const laneKey = (i: number) => `lane-${i + 1}`;

/** What the i-th agent runs on by itself. */
export const ownModel = (i: number) => {
  const own = OWN[i % OWN.length]!;
  return {
    runtime_id: `rt-${own.model.provider}`,
    model: own.model.model,
    thinking_level: own.model.thinking_level,
    runtime_config: { fallbacks: own.fallbacks },
  };
};

/** A machine with these tools, and what the server says of them. */
export function modelMachine(tools: string[]) {
  const runtimes = tools.map((provider) => ({
    id: `rt-${provider}`,
    workspace_id: WS,
    daemon_id: "machine-1",
    name: `${provider} (Bench)`,
    device_info: "Bench",
    runtime_mode: "local",
    provider,
    status: "online",
    owner_id: "me",
    last_seen_at: new Date().toISOString(),
    metadata: {},
  }));
  const api = {
    listRuntimes: () => runtimes,
    listRuntimeRateLimits: () => ({
      rate_limits: Object.fromEntries(
        runtimes.map(({ id, provider }) => [
          id,
          {
            plan_type: "",
            status: "ok",
            observed_at: new Date().toISOString(),
            windows: [
              {
                kind: "weekly",
                used_percent: 100 - (REMAINING[provider] ?? 50),
                window_minutes: 10_080,
                resets_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
                status: "ok",
              },
            ],
          },
        ]),
      ),
    }),
    initiateListModels: (runtimeId: string) => ({
      id: "req",
      runtime_id: runtimeId,
      status: "completed",
      supported: true,
      models: (REPORTED[runtimeId.slice(3)] ?? []).map((m) => ({
        id: m.id,
        label: m.label,
        provider: runtimeId.slice(3),
        ...(m.efforts ? { thinking: { supported_levels: LEVELS.slice(0, m.efforts) } } : {}),
      })),
    }),
  };
  return { runtimes, api };
}

export function modelFixture(options: ModelFixtureOptions = {}) {
  const {
    steps = STEPS,
    lanes = LANES,
    zones = ZONES,
    agents = AGENTS,
    tools = Object.keys(REPORTED),
    verify = true,
    role = "owner",
    status = steps.find((s) => s.code === "write")?.key ?? steps[0]!.key,
  } = options;
  const base = fixtureData({
    steps: steps.map(({ key, name, icon }) => ({ key, name, icon })),
    status,
    role,
    agentNames: agents,
    running: false,
    lane: lanes.length ? laneKey(Math.min(1, lanes.length - 1)) : undefined,
  });
  const agentOf = (step: ModelFixtureStep) => (step.agent === undefined ? null : `agent-${(step.agent % agents.length) + 1}`);
  const workflow: Record<string, unknown> & { steps: Record<string, unknown>[] } = {
    ...base.workflows[0]!,
    id: WORKFLOW_ID,
    name: "Atelier 12",
    project_ids: [base.project.id],
    version: "1",
    verify_other_model: verify,
    default_lane_key: lanes.length ? laneKey(Math.min(1, lanes.length - 1)) : "",
    lanes: lanes.map((name, i) => ({ key: laneKey(i), name })),
    zones: zones.map((name, i) => ({ key: `zone-${i + 1}`, name, color: ZONE_COLORS[i % ZONE_COLORS.length] })),
    steps: steps.map((step, i) => ({
      status_key: step.key,
      handler: agentOf(step) ? { type: "agent", id: agentOf(step) } : { type: "member", id: "me" },
      instructions: "",
      next_status_key: steps[i + 1]?.key ?? "done",
      ...(step.zone !== undefined && zones[step.zone] ? { zone_key: `zone-${step.zone + 1}` } : {}),
      ...(step.skip ? { lane_keys: lanes.map((_, l) => laneKey(l)).filter((_, l) => !step.skip!.includes(l)) } : {}),
      ...(step.code ? { code_role: step.code } : {}),
      ...(step.model ? { model_setting: step.model } : {}),
      ...(step.lanes
        ? {
            lane_models: Object.fromEntries(
              Object.entries(step.lanes).flatMap(([l, set]) => (lanes[Number(l)] ? [[laneKey(Number(l)), set]] : [])),
            ),
          }
        : {}),
    })),
  };
  base.project.workflow_id = WORKFLOW_ID;
  base.project.pipeline_workflow_id = null;
  const at = steps.find((s) => s.key === status);
  Object.assign(base.issue, { assignee_type: "agent", assignee_id: (at && agentOf(at)) ?? "agent-1", workflow_id: WORKFLOW_ID });
  if (base.task && options.run) Object.assign(base.task, options.run);

  const machine = modelMachine(tools);
  const roster = agents.map((name, i) => ({ ...base.agents[i]!, name, ...ownModel(i) }));
  const data = { ...base, agents: roster, workflows: [workflow as never] } as typeof base;
  const settings: Record<string, ModelSetting> = options.task ? { [status]: options.task } : {};
  const taskSettings = () => ({ issue_id: base.issue.id, status_key: base.issue.status, settings: { ...settings } });
  const writes: { workflow: Record<string, unknown>[]; task: unknown[] } = { workflow: [], task: [] };

  const api = fixtureApi(data, {
    ...machine.api,
    getFactoryLive: () => ({ workflow_id: WORKFLOW_ID, steps: [], lost: 0, days: 30, generated_at: new Date().toISOString(), supported: true }),
    updateIssueWorkflow: (_id: string, input: { steps?: Record<string, unknown>[]; verify_other_model?: boolean }) => {
      writes.workflow.push(input);
      for (const change of input.steps ?? []) {
        const step = workflow.steps.find((s) => s.status_key === change.status_key);
        if (step) Object.assign(step, change);
      }
      if (input.verify_other_model !== undefined) workflow.verify_other_model = input.verify_other_model;
      workflow.version = String(Number(workflow.version) + 1);
      return structuredClone(workflow);
    },
    listIssueWorkflows: () => ({ workflows: [structuredClone(workflow)] }),
    getIssueModelSettings: () => taskSettings(),
    setIssueModelSetting: (_id: string, set: ModelSetting | null, statusKey: string) => {
      writes.task.push({ setting: set, statusKey });
      if (set) settings[statusKey] = set;
      else delete settings[statusKey];
      return taskSettings();
    },
  } as never);
  return { api, data, writes };
}
