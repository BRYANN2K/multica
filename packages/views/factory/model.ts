/**
 * A workflow, resolved against what the workspace actually has: which statuses,
 * agents and zones still exist, which steps each lane takes, and which lines
 * the map draws. Pure: everything it needs comes in.
 */

import type { FactoryStep, FactoryWorkflow, IssueStatusCategory, WorkflowLane, WorkflowZone } from "@multica/core/types";
import type { LayoutEdge } from "./layout";

/** Statuses that stand apart from the path, in board order. */
export const ASIDE_KEYS = ["backlog", "blocked", "cancelled"] as const;
const ASIDE = new Set<string>(ASIDE_KEYS);
export const START_KEY = "todo";
export const DONE_KEY = "done";

export interface StatusInfo {
  name: string;
  category: IssueStatusCategory;
  color: string | null;
  icon: string | null;
  /** The workspace no longer has this status. */
  missing: boolean;
}

export interface ActorInfo {
  name: string;
  /** The agent, person or squad was deleted or cannot be named. */
  missing: boolean;
}

export interface ModelWords {
  checksPass: string;
  checksFail: string;
  returnsAtMost: (count: number) => string;
  published: string;
}

export interface FactoryStepModel {
  key: string;
  status: StatusInfo;
  step: FactoryStep;
  /** Set for an agent, a squad or a person; null for "nobody", the creator or the lead. */
  actor: { type: "agent" | "squad" | "member"; id: string; name: string; missing: boolean } | null;
  /** Lanes that go through; empty when all of them do. */
  lanes: string[];
  /** Its card names its lanes: it skips some, or a step of its zone does. */
  showsLanes?: boolean;
  zoneKey?: string;
  /** Where the work goes after this step, and where it comes back to. Empty: nowhere drawn. */
  nextKey: string;
  backKey: string;
  /** Statuses the instructions send to, for a step that routes by its instructions. */
  routed: string[];
}

export interface FactoryModel {
  path: FactoryStepModel[];
  done: FactoryStepModel | null;
  aside: FactoryStepModel[];
  lanes: WorkflowLane[];
  zones: WorkflowZone[];
  defaultLane: string | null;
  edges: LayoutEdge[];
  bandBefore: string | null;
  letters: Record<string, string>;
}

const REFERENCE = /\{\{status:([^}\s]+)\}\}/g;

export function referencedKeys(instructions: string): string[] {
  return [...new Set([...instructions.matchAll(REFERENCE)].map((m) => m[1]!))];
}

/** What each lane was given to stand for it, else the shortest beginning of its name that no other lane shares. */
export function laneLetters(lanes: readonly WorkflowLane[]): Record<string, string> {
  const out: Record<string, string> = {};
  const chars = (lane: WorkflowLane) => Array.from(lane.name.trim() || lane.key);
  const named = lanes.filter((lane) => lane.letter?.trim());
  for (const lane of named) out[lane.key] = lane.letter!.trim();
  for (const lane of lanes) {
    if (out[lane.key]) continue;
    const own = chars(lane);
    let size = 1;
    const prefix = (parts: string[]) => parts.slice(0, size).join("").toLocaleUpperCase();
    while (size < 3 && lanes.some((other) => other !== lane && prefix(chars(other)) === prefix(own))) size++;
    // "Lane 1" and "Lane 2" read as L1 and L2.
    const number = size > 1 ? /\d{1,2}$/.exec(lane.name.trim())?.[0] : undefined;
    let letter = number ? `${prefix(own).slice(0, 1)}${number}` : prefix(own);
    if (Object.values(out).includes(letter)) letter = `${prefix(own).slice(0, 1)}${lanes.indexOf(lane) + 1}`;
    out[lane.key] = letter;
  }
  return out;
}

/** What each lane was given to stand for it, else one letter: the first of its name that no other lane has. */
export function singleLetters(lanes: readonly Pick<WorkflowLane, "key" | "name" | "letter">[]): Record<string, string> {
  const taken = new Set(lanes.flatMap((lane) => lane.letter?.trim() || []));
  return Object.fromEntries(
    lanes.map((lane, index) => {
      if (lane.letter?.trim()) return [lane.key, lane.letter.trim()];
      const own = (lane.name.trim() || lane.key).toLocaleUpperCase();
      const letter = Array.from(own).find((char) => /\p{L}|\p{N}/u.test(char) && !taken.has(char)) ?? String(index + 1);
      taken.add(letter);
      return [lane.key, letter];
    }),
  );
}

/**
 * The color of each zone: that of the first step in it whose status has a color
 * somebody chose. A zone of the app's own statuses has none.
 */
export function zoneColors(model: Pick<FactoryModel, "path">, chosen: (step: FactoryStepModel) => string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const step of model.path) {
    const color = step.zoneKey && !out[step.zoneKey] ? chosen(step) : undefined;
    if (color) out[step.zoneKey!] = color;
  }
  return out;
}

/** The lanes a step belongs to; empty means all of them. Deleted lanes do not count. */
export function stepLanes(step: FactoryStep, lanes: readonly WorkflowLane[]): string[] {
  const known = (step.lane_keys ?? []).filter((key) => lanes.some((lane) => lane.key === key));
  return known.length === lanes.length ? [] : known;
}

export const takesStep = (step: Pick<FactoryStepModel, "lanes">, laneKey: string | null | undefined) =>
  !laneKey || step.lanes.length === 0 || step.lanes.includes(laneKey);

/** The statuses a task of this lane goes through, in order, the finished one last. */
export function lanePath(model: Pick<FactoryModel, "path" | "done">, laneKey: string | null): string[] {
  const keys = model.path.filter((s) => takesStep(s, laneKey)).map((s) => s.key);
  return model.done ? [...keys, model.done.key] : keys;
}

export function buildModel(
  workflow: Pick<FactoryWorkflow, "steps" | "lanes" | "zones" | "default_lane_key" | "merged_status_key" | "released_status_key">,
  statusOf: (key: string) => StatusInfo,
  actorOf: (type: "agent" | "squad" | "member", id: string) => ActorInfo,
  words: ModelWords,
): FactoryModel {
  const lanes = (workflow.lanes ?? []).filter((lane, i, all) => lane.key && all.findIndex((o) => o.key === lane.key) === i);
  const zones = workflow.zones ?? [];
  const zoneKeys = new Set(zones.map((z) => z.key));
  const seen = new Set<string>();
  const steps = workflow.steps.filter((s) => s.status_key && !seen.has(s.status_key) && seen.add(s.status_key));
  const listed = new Set(steps.map((s) => s.status_key));

  const pathSteps = steps.filter((s) => !ASIDE.has(s.status_key) && s.status_key !== DONE_KEY);
  const doneStep = steps.find((s) => s.status_key === DONE_KEY) ?? null;

  const sequential = (index: number) => pathSteps[index + 1]?.status_key ?? doneStep?.status_key ?? "";

  const toModel = (step: FactoryStep, index: number, onPath: boolean): FactoryStepModel => {
    const { type, id } = step.handler;
    const actor =
      (type === "agent" || type === "squad" || type === "member") && id ? { type, id, ...actorOf(type, id) } : null;
    const routes = !!step.route_by_instructions && (type === "agent" || type === "squad");
    const own = step.next_status_key && listed.has(step.next_status_key) ? step.next_status_key : "";
    return {
      key: step.status_key,
      status: statusOf(step.status_key),
      step,
      actor,
      lanes: stepLanes(step, lanes),
      zoneKey: step.zone_key && zoneKeys.has(step.zone_key) ? step.zone_key : undefined,
      nextKey: !onPath || routes ? "" : own || sequential(index),
      backKey: step.back_status_key && listed.has(step.back_status_key) && !routes ? step.back_status_key : "",
      routed: routes ? referencedKeys(step.instructions).filter((key) => listed.has(key) && key !== step.status_key) : [],
    };
  };

  const path = pathSteps.map((s, i) => toModel(s, i, true));
  const split = new Set(path.flatMap((s) => (s.lanes.length && s.zoneKey ? [s.zoneKey] : [])));
  for (const s of path) s.showsLanes = s.lanes.length > 0 || (!!s.zoneKey && split.has(s.zoneKey));
  const done = doneStep ? toModel(doneStep, -1, false) : null;
  const aside = steps.filter((s) => ASIDE.has(s.status_key)).map((s) => toModel(s, -1, false));
  const letters = laneLetters(lanes);

  const order = new Map<string, number>(path.map((s, i) => [s.key, i]));
  if (done) order.set(done.key, path.length);
  const drawn = (key: string) => order.has(key);
  const edges: LayoutEdge[] = [];
  path.forEach((s, i) => {
    const straight = sequential(i);
    if (s.nextKey && drawn(s.nextKey)) {
      const backwards = order.get(s.nextKey)! < i;
      edges.push({ from: s.key, to: s.nextKey, kind: backwards ? "back" : "next", label: s.step.gate === "checks" ? words.checksPass : undefined });
    }
    if (s.step.route_by_instructions && !s.nextKey) {
      const targets = s.routed.filter(drawn);
      if (targets.length === 0 && straight) edges.push({ from: s.key, to: straight, kind: "route" });
      for (const to of targets) edges.push({ from: s.key, to, kind: order.get(to)! < i ? "back" : "route" });
    }
    if (s.backKey && drawn(s.backKey)) {
      const parts = [
        s.step.gate === "checks" ? words.checksFail : "",
        s.step.max_returns ? words.returnsAtMost(s.step.max_returns) : "",
      ].filter(Boolean);
      edges.push({ from: s.key, to: s.backKey, kind: "back", label: parts.join(" · ") || undefined });
    }
  });

  // The step a merge leaves from also leads to the release step, when it publishes.
  const released = workflow.released_status_key;
  if (released && drawn(released))
    for (const s of path)
      if (s.nextKey && s.nextKey === (workflow.merged_status_key || DONE_KEY) && s.nextKey !== released && order.get(released)! > order.get(s.key)!)
        edges.push({ from: s.key, to: released, kind: "route", label: words.published });

  // A lane that skips steps gets its own line over them, named by its letters.
  const skips = new Map<string, { from: string; to: string; names: string[] }>();
  for (const lane of lanes) {
    path.forEach((s) => {
      if (!takesStep(s, lane.key) || !s.nextKey || !order.has(s.nextKey)) return;
      let at = order.get(s.nextKey)!;
      if (at <= order.get(s.key)!) return;
      const planned = at;
      while (at < path.length && !takesStep(path[at]!, lane.key)) at++;
      if (at === planned) return;
      const to = path[at]?.key ?? done?.key;
      if (!to) return;
      const id = `${s.key}>${to}`;
      const found = skips.get(id) ?? { from: s.key, to, names: [] };
      found.names.push(letters[lane.key]!);
      skips.set(id, found);
    });
  }
  for (const skip of skips.values()) edges.push({ from: skip.from, to: skip.to, kind: "skip", label: skip.names.join(" ") });

  const bandBefore = lanes.length === 0 ? null : (path.find((s) => s.lanes.length > 0)?.key ?? path.find((s) => s.zoneKey)?.key ?? path[0]?.key ?? null);

  return {
    path,
    done,
    aside,
    lanes,
    zones: zones.filter((z) => path.some((s) => s.zoneKey === z.key)),
    defaultLane: lanes.find((l) => l.key === workflow.default_lane_key)?.key ?? lanes[0]?.key ?? null,
    edges,
    bandBefore,
    letters,
  };
}
