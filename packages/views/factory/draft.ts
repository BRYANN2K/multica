/**
 * Editing a workflow before it is published: pure operations on a draft, the
 * history behind undo and redo, what changed, and the save it turns into.
 */

import type { FactoryDraftInput } from "@multica/core/factory/types";
import type {
  ContractField,
  FactoryStep,
  FactoryWorkflow,
  IssueStatusCategory,
  IssueWorkflowHandler,
  IssueWorkflowStepInput,
  IssueWorkflowWriteRequest,
  StartingPoint,
  WorkflowLane,
  WorkflowZone,
} from "@multica/core/types";
import { referencedKeys } from "./model";

/** The color the server gives a new status that asks for none, by category. */
export const NEW_STATUS_COLOR: Record<IssueStatusCategory, string> = {
  unstarted: "#94a3b8",
  started: "#3b82f6",
  done: "#22c55e",
  closed: "#64748b",
};

export interface DraftStep extends FactoryStep {
  /** A status the workspace does not have yet; publishing creates it. */
  new_status?: { name: string; category?: IssueStatusCategory; color?: string; icon?: string };
}

export interface Draft {
  name: string;
  description: string;
  steps: DraftStep[];
  lanes: WorkflowLane[];
  zones: WorkflowZone[];
  default_lane_key?: string;
  merged_status_key?: string;
  released_status_key?: string;
  /** Absent on a draft saved before they existed: publishing keeps the published ones. */
  starting_points?: StartingPoint[];
  /** Status a task passed to another studio takes; empty leaves it on its step. Absent like `starting_points`. */
  handed_status_key?: string;
  /** Free fields a task takes along to another studio. Absent like `starting_points`. */
  contract_fields?: ContractField[];
  /** Icon and color changes of existing statuses, applied when publishing. */
  status_edits?: Record<string, { icon?: string; color?: string; name?: string }>;
}

export const FIXED_HEAD = ["backlog", "todo"] as const;
export const FIXED_TAIL = ["blocked", "done", "cancelled"] as const;
export const REQUIRED = ["todo", "done", "cancelled"] as const;
const FIXED = new Set<string>([...FIXED_HEAD, ...FIXED_TAIL]);

export const isNewKey = (key: string) => key.startsWith("new:");

const NONE: IssueWorkflowHandler = { type: "none" };
export const blankStep = (status_key: string, rest: Partial<DraftStep> = {}): DraftStep => ({ status_key, handler: NONE, instructions: "", ...rest });

/** A workflow or its saved draft, as something to edit. What a draft leaves out shows as `published` has it. */
export function draftOf(
  workflow: Pick<
    FactoryWorkflow,
    "name" | "description" | "steps" | "lanes" | "zones" | "default_lane_key" | "merged_status_key" | "released_status_key" | "starting_points" | "handed_status_key" | "contract_fields"
  >,
  published?: Draft,
): Draft {
  return {
    name: workflow.name ?? "",
    description: workflow.description ?? "",
    steps: order(workflow.steps.map((s) => ({ ...s }))),
    lanes: (workflow.lanes ?? []).map((l) => ({ ...l })),
    zones: (workflow.zones ?? []).map((z) => ({ ...z })),
    default_lane_key: workflow.default_lane_key,
    merged_status_key: workflow.merged_status_key,
    released_status_key: workflow.released_status_key,
    starting_points: (workflow.starting_points ?? published?.starting_points)?.map((p) => ({ ...p })),
    handed_status_key: workflow.handed_status_key ?? published?.handed_status_key,
    contract_fields: (workflow.contract_fields ?? published?.contract_fields)?.map((f) => ({ ...f })),
  };
}

/** Nothing but the three required statuses. */
export const emptyDraft = (name = ""): Draft => ({
  name,
  description: "",
  steps: REQUIRED.map((key) => blankStep(key)),
  lanes: [],
  zones: [],
});

/** Fixed statuses keep their places at both ends; the others keep their order. */
export function order<S extends { status_key: string }>(steps: S[]): S[] {
  const at = (key: string) => steps.filter((s) => s.status_key === key).slice(0, 1);
  return [...FIXED_HEAD.flatMap(at), ...steps.filter((s) => !FIXED.has(s.status_key)), ...FIXED_TAIL.flatMap(at)];
}

/** The steps a person can move: the path without its fixed start and finish. */
export const pathOf = (draft: Draft): DraftStep[] => draft.steps.filter((s) => s.status_key === "todo" || !FIXED.has(s.status_key));
export const middleOf = (draft: Draft): DraftStep[] => draft.steps.filter((s) => !FIXED.has(s.status_key));

function withPath(draft: Draft, path: DraftStep[]): Draft {
  const others = draft.steps.filter((s) => FIXED.has(s.status_key) && s.status_key !== "todo");
  return { ...draft, steps: order([...path, ...others]) };
}

export const stepOf = (draft: Draft, key: string) => draft.steps.find((s) => s.status_key === key);

export const patchStep = (draft: Draft, key: string, patch: Partial<DraftStep>): Draft => ({
  ...draft,
  steps: draft.steps.map((s) => (s.status_key === key ? { ...s, ...patch } : s)),
});

/** `index` is a place in the path; nothing goes before the first step. */
export function addStep(draft: Draft, step: DraftStep, index: number): Draft {
  if (draft.steps.some((s) => s.status_key === step.status_key)) return draft;
  if (FIXED.has(step.status_key)) return { ...draft, steps: order([...draft.steps, step]) };
  const path = pathOf(draft);
  const at = Math.min(path.length, Math.max(path.length ? 1 : 0, index));
  const before = path[at - 1];
  const after = path[at];
  // Inside a zone, the new step joins it, so zones stay in one piece.
  const zone = step.zone_key ?? (before?.zone_key && before.zone_key === after?.zone_key ? before.zone_key : undefined);
  path.splice(at, 0, zone ? { ...step, zone_key: zone } : step);
  return withPath(draft, path);
}

/** Moves a step to a place in the path, joining the zone it lands inside. */
export function moveStep(draft: Draft, key: string, index: number, zoneKey?: string | null): Draft {
  if (FIXED.has(key)) return draft;
  const path = pathOf(draft);
  const from = path.findIndex((s) => s.status_key === key);
  if (from < 0) return draft;
  const [step] = path.splice(from, 1);
  const at = Math.min(path.length, Math.max(1, index));
  const before = path[at - 1];
  const after = path[at];
  let zone: string | undefined;
  if (zoneKey !== undefined) zone = zoneKey ?? undefined;
  else if (before?.zone_key && before.zone_key === after?.zone_key) zone = before.zone_key;
  // At the edge of its own zone a step stays in it.
  else if (step!.zone_key && (before?.zone_key === step!.zone_key || after?.zone_key === step!.zone_key)) zone = step!.zone_key;
  path.splice(at, 0, { ...step!, zone_key: zone });
  return withPath(draft, path);
}

/** Steps whose lines or instructions point at this one. */
export function referrers(draft: Draft, key: string): string[] {
  return draft.steps
    .filter((s) => s.status_key !== key && (s.next_status_key === key || s.back_status_key === key || referencedKeys(s.instructions).includes(key)))
    .map((s) => s.status_key);
}

/** Where merges and passed tasks lead follows a step that is switched to another status or removed. */
const repointEnds = (draft: Draft, key: string, next: string | undefined): Draft => ({
  ...draft,
  merged_status_key: draft.merged_status_key === key ? next : draft.merged_status_key,
  released_status_key: draft.released_status_key === key ? next : draft.released_status_key,
  // Empty, not absent: a save that leaves it out keeps the published one.
  handed_status_key: draft.handed_status_key === key ? (next ?? "") : draft.handed_status_key,
});

/** Steps a merge may lead to: merged work neither waits to start nor is given up. */
export const afterMergeSteps = (draft: Draft) =>
  draft.steps.filter((s) => s.status_key === "done" || !FIXED.has(s.status_key)).map((s) => s.status_key);

/** Steps a passed task may end on: it neither starts over nor waits. */
export const handedSteps = (draft: Draft) =>
  draft.steps.filter((s) => !["backlog", "todo", "blocked"].includes(s.status_key)).map((s) => s.status_key);

export function removeStep(draft: Draft, key: string): Draft {
  if ((REQUIRED as readonly string[]).includes(key)) return draft;
  return {
    ...repointEnds(draft, key, undefined),
    steps: draft.steps
      .filter((s) => s.status_key !== key)
      .map((s) => ({
        ...s,
        ...(s.next_status_key === key ? { next_status_key: undefined } : {}),
        ...(s.back_status_key === key ? { back_status_key: undefined } : {}),
      })),
  };
}

/** Switches a step to another status of the workspace; its handoff and lines follow it. */
export function replaceStatus(draft: Draft, key: string, next: string): Draft {
  if (FIXED.has(key) || draft.steps.some((s) => s.status_key === next)) return draft;
  const re = new RegExp(`\\{\\{status:${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\}\\}`, "g");
  return {
    ...repointEnds(draft, key, next),
    steps: draft.steps.map((s) => ({
      ...s,
      ...(s.status_key === key ? { status_key: next, new_status: undefined } : {}),
      ...(s.next_status_key === key ? { next_status_key: next } : {}),
      ...(s.back_status_key === key ? { back_status_key: next } : {}),
      instructions: s.instructions.replace(re, `{{status:${next}}}`),
    })),
  };
}

const freshKey = (prefix: string, taken: readonly { key: string }[]) => {
  let n = taken.length + 1;
  while (taken.some((t) => t.key === `${prefix}${n}`)) n++;
  return `${prefix}${n}`;
};

export function addLane(draft: Draft, name: string): Draft {
  const key = freshKey("lane-", draft.lanes);
  return { ...draft, lanes: [...draft.lanes, { key, name }], default_lane_key: draft.default_lane_key ?? key };
}

export const patchLane = (draft: Draft, key: string, patch: Partial<WorkflowLane>): Draft => ({
  ...draft,
  lanes: draft.lanes.map((l) => (l.key === key ? { ...l, ...patch, key } : l)),
});

/** Marks the one lane of what automations find, or none. */
export const setUpkeepLane = (draft: Draft, key: string | null): Draft => ({
  ...draft,
  lanes: draft.lanes.map(({ upkeep: _, ...lane }) => (lane.key === key ? { ...lane, upkeep: true } : lane)),
});

export function removeLane(draft: Draft, key: string): Draft {
  const lanes = draft.lanes.filter((l) => l.key !== key);
  return {
    ...draft,
    lanes,
    default_lane_key: draft.default_lane_key === key ? lanes[0]?.key : draft.default_lane_key,
    steps: draft.steps.map((s) => (s.lane_keys ? { ...s, lane_keys: s.lane_keys.filter((k) => k !== key) } : s)),
    ...(draft.starting_points
      ? { starting_points: draft.starting_points.map((p) => (p.lane_key === key ? { ...p, lane_key: undefined } : p)) }
      : {}),
  };
}

/** A step in no lane key goes through every lane; unticking one keeps the others. */
export function toggleStepLane(draft: Draft, stepKey: string, laneKey: string): Draft {
  const step = stepOf(draft, stepKey);
  if (!step) return draft;
  const all = draft.lanes.map((l) => l.key);
  const now = step.lane_keys?.filter((k) => all.includes(k)) ?? [];
  const current = now.length ? now : all;
  const next = current.includes(laneKey) ? current.filter((k) => k !== laneKey) : [...current, laneKey];
  if (next.length === 0) return draft;
  return patchStep(draft, stepKey, { lane_keys: next.length === all.length ? [] : next });
}

/** Puts a step in a zone, or takes it out, keeping each zone in one piece. */
export function setStepZone(draft: Draft, key: string, zoneKey: string | null): Draft {
  const path = pathOf(draft);
  const index = path.findIndex((s) => s.status_key === key);
  if (index < 0) return draft;
  if (!zoneKey) {
    const step = path[index]!;
    const zone = step.zone_key;
    const without = patchStep(draft, key, { zone_key: undefined });
    // Taken out of the middle, it moves after the rest of the zone.
    const last = path.reduce((at, s, i) => (s.zone_key === zone ? i : at), index);
    return zone && index > 0 && path[index - 1]?.zone_key === zone && last > index ? moveStep(without, key, last, null) : without;
  }
  const members = path.map((s, i) => [s, i] as const).filter(([s]) => s.zone_key === zoneKey && s.status_key !== key);
  if (members.length === 0) return patchStep(draft, key, { zone_key: zoneKey });
  const first = members[0]![1];
  const last = members[members.length - 1]![1];
  if (index >= first - 1 && index <= last + 1) return patchStep(draft, key, { zone_key: zoneKey });
  return moveStep(draft, key, index < first ? first - 1 : last + 1, zoneKey);
}

export function addZone(draft: Draft, name: string, stepKey?: string): Draft {
  const key = freshKey("zone-", draft.zones);
  const next = { ...draft, zones: [...draft.zones, { key, name }] };
  return stepKey ? patchStep(next, stepKey, { zone_key: key }) : next;
}

export const patchZone = (draft: Draft, key: string, patch: Partial<WorkflowZone>): Draft => ({
  ...draft,
  zones: draft.zones.map((z) => (z.key === key ? { ...z, ...patch, key } : z)),
});

export const removeZone = (draft: Draft, key: string): Draft => ({
  ...draft,
  zones: draft.zones.filter((z) => z.key !== key),
  steps: draft.steps.map((s) => (s.zone_key === key ? { ...s, zone_key: undefined } : s)),
});

/** The first of "name", "name 2", "name 3"… that no factory has. */
export function freeName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((n) => n.trim().toLocaleLowerCase()));
  if (!name.trim() || !used.has(name.trim().toLocaleLowerCase())) return name;
  let n = 2;
  while (used.has(`${name.trim()} ${n}`.toLocaleLowerCase())) n++;
  return `${name.trim().slice(0, 60)} ${n}`;
}

// ---- undo and redo ----

export interface History {
  past: Draft[];
  present: Draft;
  future: Draft[];
  /** Edits with the same tag in a row count as one (typing in a field). */
  tag: string | null;
}

export const HISTORY_LIMIT = 100;
export const startHistory = (present: Draft): History => ({ past: [], present, future: [], tag: null });

export function push(history: History, next: Draft, tag: string | null = null): History {
  if (next === history.present || JSON.stringify(next) === JSON.stringify(history.present)) return history;
  if (tag && tag === history.tag) return { ...history, present: next, future: [] };
  return { past: [...history.past, history.present].slice(-HISTORY_LIMIT), present: next, future: [], tag };
}

export function undo(history: History): History {
  const previous = history.past[history.past.length - 1];
  if (!previous) return history;
  return { past: history.past.slice(0, -1), present: previous, future: [history.present, ...history.future], tag: null };
}

export function redo(history: History): History {
  const [next, ...future] = history.future;
  if (!next) return history;
  return { past: [...history.past, history.present], present: next, future, tag: null };
}

// ---- what changed ----

export type ChangeKind =
  | "name"
  | "description"
  | "step_added"
  | "step_removed"
  | "step_moved"
  | "handler"
  | "instructions"
  | "lines"
  | "gate"
  | "returns"
  | "optional"
  | "child"
  | "step_lanes"
  | "own_name"
  | "replies"
  | "step_zone"
  | "view"
  | "look"
  | "lane_added"
  | "lane_removed"
  | "lane_changed"
  | "zone_added"
  | "zone_removed"
  | "zone_changed"
  | "after_merge"
  | "starting_points"
  | "passing";

export interface Change {
  kind: ChangeKind;
  /** The step, lane or zone it is about. */
  key?: string;
}

/** One reply a line; what the server keeps of them. */
export const saidReplies = (replies: readonly string[] | undefined): string[] => [...new Set((replies ?? []).map((line) => line.trim()).filter(Boolean))];

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const list = (value: string[] | undefined) => [...(value ?? [])].sort();

export function changes(base: Draft, next: Draft): Change[] {
  const out: Change[] = [];
  if (base.name.trim() !== next.name.trim()) out.push({ kind: "name" });
  if (base.description.trim() !== next.description.trim()) out.push({ kind: "description" });
  const before = new Map(base.steps.map((s) => [s.status_key, s]));
  const after = new Map(next.steps.map((s) => [s.status_key, s]));
  for (const key of after.keys()) if (!before.has(key)) out.push({ kind: "step_added", key });
  for (const key of before.keys()) if (!after.has(key)) out.push({ kind: "step_removed", key });
  const keptBefore = base.steps.map((s) => s.status_key).filter((k) => after.has(k));
  const keptAfter = next.steps.map((s) => s.status_key).filter((k) => before.has(k));
  // The fewest steps that moved: those outside the longest run kept in order.
  for (const key of movedKeys(keptBefore, keptAfter)) out.push({ kind: "step_moved", key });
  for (const [key, a] of before) {
    const b = after.get(key);
    if (!b) continue;
    if (!same([a.handler.type, a.handler.id ?? null], [b.handler.type, b.handler.id ?? null])) out.push({ kind: "handler", key });
    if (a.instructions !== b.instructions) out.push({ kind: "instructions", key });
    if (!same([a.next_status_key, a.back_status_key, !!a.route_by_instructions], [b.next_status_key, b.back_status_key, !!b.route_by_instructions]))
      out.push({ kind: "lines", key });
    if ((a.gate ?? "none") !== (b.gate ?? "none")) out.push({ kind: "gate", key });
    if ((a.max_returns ?? 0) !== (b.max_returns ?? 0)) out.push({ kind: "returns", key });
    if (!same([!!a.optional, a.condition ?? ""], [!!b.optional, b.condition ?? ""])) out.push({ kind: "optional", key });
    if ((a.child_workflow_id ?? "") !== (b.child_workflow_id ?? "")) out.push({ kind: "child", key });
    if (!same(list(a.lane_keys), list(b.lane_keys))) out.push({ kind: "step_lanes", key });
    if ((a.zone_key ?? "") !== (b.zone_key ?? "")) out.push({ kind: "step_zone", key });
    if ((a.view ?? "") !== (b.view ?? "")) out.push({ kind: "view", key });
    if ((a.name ?? "").trim() !== (b.name ?? "").trim() || (a.icon ?? "") !== (b.icon ?? "")) out.push({ kind: "own_name", key });
    if (!same(saidReplies(a.replies), saidReplies(b.replies))) out.push({ kind: "replies", key });
  }
  for (const key of Object.keys(next.status_edits ?? {})) out.push({ kind: "look", key });
  const compare = (kind: "lane" | "zone", a: { key: string }[], b: { key: string }[]) => {
    for (const item of b) {
      const old = a.find((x) => x.key === item.key);
      if (!old) out.push({ kind: `${kind}_added`, key: item.key });
      else if (!same(old, item)) out.push({ kind: `${kind}_changed`, key: item.key });
    }
    for (const item of a) if (!b.some((x) => x.key === item.key)) out.push({ kind: `${kind}_removed`, key: item.key });
  };
  compare("lane", base.lanes, next.lanes);
  compare("zone", base.zones, next.zones);
  if ((base.default_lane_key ?? "") !== (next.default_lane_key ?? "") && base.lanes.length && next.lanes.length)
    out.push({ kind: "lane_changed", key: next.default_lane_key });
  if (!same([base.merged_status_key || null, base.released_status_key || null], [next.merged_status_key || null, next.released_status_key || null])) out.push({ kind: "after_merge" });
  if (next.starting_points && !same(base.starting_points ?? [], next.starting_points)) out.push({ kind: "starting_points" });
  if (
    (next.handed_status_key !== undefined && (base.handed_status_key ?? "") !== next.handed_status_key) ||
    (next.contract_fields && !same(base.contract_fields ?? [], next.contract_fields))
  )
    out.push({ kind: "passing" });
  return out;
}

function movedKeys(a: string[], b: string[]): string[] {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const table = Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) table[i]![j] = a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
  const kept = new Set<string>();
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) {
      kept.add(a[i]!);
      i++;
      j++;
    } else if (table[i + 1]![j]! >= table[i]![j + 1]!) i++;
    else j++;
  }
  return b.filter((key) => !kept.has(key));
}

// ---- the save ----

export type DraftProblem =
  | { kind: "name" }
  | { kind: "name_taken"; name: string }
  | { kind: "too_many"; count: number }
  | { kind: "broken_reference"; key: string }
  | { kind: "needs_admin"; names: string[] }
  | { kind: "duplicate_name"; name: string };

export const MAX_STEPS = 50;

export function problems(
  draft: Draft,
  canCreateStatus: boolean,
  existingNames: ReadonlySet<string> = new Set(),
  otherFactories: ReadonlySet<string> = new Set(),
): DraftProblem[] {
  const out: DraftProblem[] = [];
  if (!draft.name.trim()) out.push({ kind: "name" });
  else if (otherFactories.has(draft.name.trim().toLocaleLowerCase())) out.push({ kind: "name_taken", name: draft.name.trim() });
  if (draft.steps.length > MAX_STEPS) out.push({ kind: "too_many", count: draft.steps.length });
  const listed = new Set(draft.steps.map((s) => s.status_key));
  for (const step of draft.steps) {
    if (referencedKeys(step.instructions).some((key) => !listed.has(key))) out.push({ kind: "broken_reference", key: step.status_key });
  }
  const created = draft.steps.flatMap((s) => (s.new_status ? [s.new_status.name] : []));
  if (!canCreateStatus && created.length) out.push({ kind: "needs_admin", names: created });
  const seen = new Set<string>();
  for (const name of created) {
    const lower = name.trim().toLocaleLowerCase();
    if (seen.has(lower) || existingNames.has(lower)) out.push({ kind: "duplicate_name", name });
    seen.add(lower);
  }
  return out;
}

/** Points steps that would create a status at the one the workspace already has by that name. */
export function withExistingStatuses(draft: Draft, statuses: readonly { key: string; name: string }[]): Draft {
  let next = draft;
  for (const step of draft.steps) {
    if (!step.new_status) continue;
    const name = step.new_status.name.trim().toLocaleLowerCase();
    const found = statuses.find((s) => s.name.trim().toLocaleLowerCase() === name);
    if (found && !FIXED.has(found.key)) next = replaceStatus(next, step.status_key, found.key);
  }
  return next;
}

/**
 * What a save sends. A status the draft wants is named by `new_status`, which
 * the server creates. A save cannot point a line at one; a draft can, by the
 * step's placeholder key.
 */
export function writeOf(draft: Draft, options: { isDefault?: boolean; placeholders?: boolean } = {}): IssueWorkflowWriteRequest {
  const real = new Set(draft.steps.flatMap((s) => (s.new_status && !options.placeholders ? [] : [s.status_key])));
  const lanes = new Set(draft.lanes.map((l) => l.key));
  const zones = new Set(draft.zones.map((z) => z.key));
  const steps: IssueWorkflowStepInput[] = order(draft.steps).map((step) => {
    const { status_key, new_status, handler, instructions, next_status_key, back_status_key, route_by_instructions, zone_key, lane_keys, gate, max_returns, child_workflow_id, view, lane_models, replies, ...rest } = step;
    // What a handoff saves depends on who runs it, as in the handoff form: a
    // person gets no instructions and no lines, unless the step moves on by
    // itself and needs somewhere to go back to.
    const runs = handler.type === "agent" || handler.type === "squad";
    const lines = (runs && !route_by_instructions) || gate === "checks";
    const handoff = {
      ...rest,
      ...(handler.type === "none" ? {} : { handler, instructions: runs ? instructions : "" }),
      ...(runs ? { route_by_instructions: !!route_by_instructions } : {}),
      // Where the work of a person leads is drawn, and kept when it was set.
      ...((lines || handler.type === "member") && next_status_key && real.has(next_status_key) ? { next_status_key } : {}),
      ...(lines && back_status_key && real.has(back_status_key) ? { back_status_key } : {}),
      zone_key: zone_key && zones.has(zone_key) ? zone_key : "",
      lane_keys: (lane_keys ?? []).filter((k) => lanes.has(k)),
      gate: gate ?? "none",
      max_returns: max_returns ?? 0,
      child_workflow_id: child_workflow_id ?? "",
      view: view ?? "",
      ...(replies ? { replies: saidReplies(replies) } : {}),
      // A removed lane takes its model with it: the server refuses a model set
      // for a lane the workflow does not have.
      ...(lane_models ? { lane_models: Object.fromEntries(Object.entries(lane_models).filter(([k]) => lanes.has(k))) } : {}),
    };
    return new_status
      ? { ...(options.placeholders ? { status_key } : {}), new_status: { name: new_status.name.trim(), ...(new_status.category ? { category: new_status.category } : {}), ...(new_status.color ? { color: new_status.color } : {}), ...(new_status.icon ? { icon: new_status.icon as never } : {}) }, ...handoff }
      : { status_key, ...handoff };
  });
  return {
    ...(options.isDefault ? {} : { name: draft.name.trim() }),
    description: draft.description.trim(),
    steps,
    lanes: draft.lanes,
    zones: draft.zones,
    default_lane_key: draft.default_lane_key ?? "",
    merged_status_key: options.placeholders || real.has(draft.merged_status_key ?? "") ? (draft.merged_status_key ?? "") : "",
    released_status_key: options.placeholders || real.has(draft.released_status_key ?? "") ? (draft.released_status_key ?? "") : "",
    ...(draft.starting_points ? { starting_points: draft.starting_points.map((p) => ({ ...p, lane_key: p.lane_key && lanes.has(p.lane_key) ? p.lane_key : undefined })) } : {}),
    ...(draft.handed_status_key === undefined
      ? {}
      : { handed_status_key: options.placeholders || real.has(draft.handed_status_key) ? draft.handed_status_key : "" }),
    ...(draft.contract_fields ? { contract_fields: draft.contract_fields.map((f) => ({ ...f, name: f.name.trim() })) } : {}),
  } as IssueWorkflowWriteRequest;
}

/** Whether lines or instructions point at a step whose status does not exist yet. */
export const pointsAtNew = (draft: Draft) =>
  isNewKey(draft.merged_status_key ?? "") ||
  isNewKey(draft.released_status_key ?? "") ||
  isNewKey(draft.handed_status_key ?? "") ||
  draft.steps.some(
    (s) => (s.next_status_key && isNewKey(s.next_status_key)) || (s.back_status_key && isNewKey(s.back_status_key)) || referencedKeys(s.instructions).some(isNewKey),
  );

/**
 * The draft as the server keeps and publishes it: the same as a save, with every
 * field spelled out, since publishing reads them all.
 */
export function documentOf(draft: Draft, name = draft.name.trim()): FactoryDraftInput {
  const write = writeOf(draft, { placeholders: true });
  return {
    name,
    description: write.description ?? "",
    steps: (write.steps ?? []).map((step) => ({ handler: NONE, instructions: "", ...step })) as FactoryDraftInput["steps"],
    lanes: draft.lanes,
    zones: draft.zones,
    default_lane_key: draft.default_lane_key ?? "",
    merged_status_key: draft.merged_status_key ?? "",
    released_status_key: draft.released_status_key ?? "",
    ...(write.starting_points ? { starting_points: write.starting_points } : {}),
    ...(write.handed_status_key === undefined ? {} : { handed_status_key: write.handed_status_key }),
    ...(write.contract_fields ? { contract_fields: write.contract_fields } : {}),
  };
}
