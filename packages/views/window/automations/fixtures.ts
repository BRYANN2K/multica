/**
 * A synthetic workspace with automations, for their tests and the capture
 * harness (`apps/desktop/test/automations-harness`). Not part of the app.
 */

import type {
  Autopilot,
  AutopilotTrigger,
  AutomationRoad,
  AutomationRun,
  FindingPolicy,
  FindingPolicyPatch,
  ModelSetting,
} from "@multica/core/types";
import { modelMachine, ownModel } from "../../model-setting/fixtures";
import { fixtureApi, fixtureData, WS, type FixtureOptions, type FixtureStep } from "../task-view/fixtures";

const AT = "2027-01-01T09:00:00Z";

/** A moment of the viewer's own day, some days from today. */
export const clock = (days: number, hour: number, minute: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
};

export interface FixtureLane {
  key: string;
  name: string;
  rule?: string;
  /** The steps it skips. */
  skip?: string[];
}

export interface AutomationFixtureOptions extends Omit<FixtureOptions, "lanes"> {
  /** One entry per studio of the pipeline; the tasks are born in the first. */
  lanes?: FixtureLane[];
  /** Who holds each step: an agent's number, or "person". Agents by default. */
  holders?: Record<string, number | "person">;
  mergesCode?: boolean;
  unattended?: boolean;
  canAllow?: boolean;
  automations?: Partial<Autopilot>[];
  runs_of?: Record<string, AutomationRun[]>;
  policy?: Partial<FindingPolicy>;
  /** The model of their own runs; undefined as from a server that keeps none. */
  model?: ModelSetting | null;
  triggers?: Partial<AutopilotTrigger>[];
}

export const run = (over: Partial<AutomationRun>): AutomationRun => ({
  id: `run-${Math.random()}`,
  status: "completed",
  source: "schedule",
  triggered_at: clock(-1, 6, 1),
  completed_at: clock(-1, 6, 9),
  failure_reason: null,
  reason_code: null,
  draft: false,
  headline: "",
  findings: { reported: 0, opened: 0, added: 0, over_cap: [], problem: "" },
  tasks: [],
  ...over,
});

export function automationFixture(options: AutomationFixtureOptions = {}) {
  const base = fixtureData({ ...options, lanes: undefined });
  const studios = base.studios;
  const lanes = options.lanes ?? [{ key: "usual", name: "Usual" }];
  const policy: FindingPolicy = {
    cap: 3,
    update_open: true,
    urgent_from: "high",
    notify_me: false,
    studio_workflow_id: `wf-${studios[0]?.key}`,
    lane_key: lanes[0]?.key ?? "",
    ...options.policy,
  };
  const automations = (options.automations ?? [{}]).map(
    (a, i): Autopilot => ({
      id: `auto-${i + 1}`,
      workspace_id: WS,
      title: `Watch ${i + 1}`,
      description: "Look for what is out of date.",
      project_id: "project-1",
      assignee_type: "agent",
      assignee_id: "agent-1",
      status: "active",
      pause_reason: null,
      execution_mode: "findings",
      quiet_hours: null,
      issue_title_template: null,
      created_by_type: "member",
      created_by_id: "me",
      last_run_at: null,
      created_at: AT,
      updated_at: AT,
      trigger_kinds: ["schedule"],
      schedules: [{ cron_expression: "0 6 * * *", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }],
      next_run_at: clock(1, 6, 0),
      last_run_status: null,
      subscribers: [],
      can_write: true,
      can_manage_access: true,
      ...a,
    }),
  );
  const model = "model" in options ? options.model : null;
  const state = { policy, model, unattended: options.unattended ?? false, supported: true };
  const runsOf = (id: string) => options.runs_of?.[id] ?? [];

  const road = (choice: { studio?: string; lane?: string }): AutomationRoad => {
    const studioId = choice.studio ?? state.policy.studio_workflow_id;
    const studio = studios.find((s) => `wf-${s.key}` === studioId);
    const laneKey = choice.lane ?? state.policy.lane_key;
    const lane = lanes.find((l) => l.key === laneKey);
    const steps = (studio?.steps ?? []).filter((s: FixtureStep) => !lane?.skip?.includes(s.key));
    const held = steps.map((s: FixtureStep, i: number) => {
      const holder = options.holders?.[s.key] ?? (i % base.agents.length) + 1;
      return holder === "person"
        ? { status_key: s.key, holder_type: "member", holder_id: "me", person: true }
        : { status_key: s.key, holder_type: "agent", holder_id: `agent-${holder}`, person: false };
    });
    const merges = options.mergesCode ?? true;
    const nobody = !held.some((s) => s.person);
    return {
      project_id: "project-1",
      studios: studios.map((s) => ({ workflow_id: `wf-${s.key}`, status_key: s.key })),
      studio_workflow_id: studio ? studioId : "",
      proposes: false,
      workflow_id: studio ? studioId : null,
      lanes: studio ? lanes.map(({ key, name, rule }) => ({ key, name, ...(rule ? { rule } : {}) })) : [],
      lane_key: laneKey,
      steps: held,
      merges_code: merges,
      unattended_merge_allowed: state.unattended,
      can_allow: options.canAllow ?? true,
      problem: laneKey && studio && !lane ? "lane_gone" : merges && nobody && held.length > 0 && !state.unattended ? "no_person" : "",
    };
  };

  const agents = base.agents.map((agent, i) => ({ ...agent, ...ownModel(i) })) as typeof base.agents;
  return { ...base, agents, automations, state, runsOf, road, triggers: options.triggers ?? [] };
}

export type AutomationFixture = ReturnType<typeof automationFixture>;

export function automationApi(data: AutomationFixture, overrides: Record<string, (...args: never[]) => unknown> = {}) {
  const find = (id: string) => data.automations.find((a) => a.id === id)!;
  return fixtureApi(data, {
    ...modelMachine(["claude", "codex"]).api,
    listAutopilots: () => ({ autopilots: data.automations.map((a) => ({ ...a })), total: data.automations.length }),
    getAutopilot: (id: string) => ({
      autopilot: { ...find(id) },
      triggers: data.triggers.map((t, i) => ({
        id: `trigger-${i + 1}`,
        autopilot_id: id,
        kind: "schedule",
        enabled: true,
        cron_expression: null,
        timezone: null,
        next_run_at: null,
        webhook_token: null,
        label: null,
        created_at: AT,
        updated_at: AT,
        ...t,
      })),
      collaborators: [],
    }),
    listAutomationWatch: () => ({
      supported: true,
      items: data.automations.map((a) => ({ autopilot_id: a.id, last_run: data.runsOf(a.id)[0] ?? null, events: [] })),
    }),
    getAutomationWatch: (_ws: string, id: string) => ({ supported: true, policy: { ...data.state.policy }, runs: data.runsOf(id), model_setting: data.state.model }),
    setAutomationModel: (_ws: string, _id: string, setting: ModelSetting | null) => (data.state.model = setting),
    getAutomationRoad: (_ws: string, _id: string, choice: { studio?: string; lane?: string }) => data.road(choice),
    setFindingPolicy: (_ws: string, _id: string, { notify, ...patch }: FindingPolicyPatch) => {
      Object.assign(data.state.policy, patch, notify === undefined ? {} : { notify_me: notify });
      return { ...data.state.policy };
    },
    setUnattendedMerge: (_ws: string, _project: string, allowed: boolean) => {
      data.state.unattended = allowed;
    },
    updateAutopilot: (id: string, patch: Partial<Autopilot>) => ({ ...Object.assign(find(id), patch) }),
    getAutopilotQuotaUsage: () => null,
    ...overrides,
  });
}
