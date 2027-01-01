/** Workflows made to break the map: any size, any names, anything deleted. */

import type { FactoryStep, FactoryWorkflow, WorkflowLane, WorkflowZone } from "@multica/core/types";
import type { ActorInfo, ModelWords, StatusInfo } from "./model";

export const WORDS: ModelWords = {
  checksPass: "checks pass",
  checksFail: "checks fail",
  returnsAtMost: (n) => `${n} returns at most`,
  published: "if it publishes",
};

export const NAMES = {
  one: "A",
  long: "Quality assurance and release readiness review with the whole team 1234",
  german: "Qualitätssicherungsabnahmeprüfung für Zahlungsabwicklung",
  japanese: "支払い処理の受け入れテストと品質保証レビュー",
  arabic: "مراجعة ضمان الجودة وقبول الدفع",
};

export interface FixtureOptions {
  steps: number;
  zones?: number[];
  lanes?: number;
  /** Lanes skip the steps at these positions. */
  skip?: Record<number, string[]>;
  back?: [number, number][];
  names?: string[];
  gate?: number[];
}

export function fixtureWorkflow(o: FixtureOptions): FactoryWorkflow {
  const keys = Array.from({ length: o.steps }, (_, i) => (i === 0 ? "todo" : `s${i}`));
  const lanes: WorkflowLane[] = Array.from({ length: o.lanes ?? 0 }, (_, i) => ({ key: `l${i}`, name: ["Express", "Normal", "Sensitive", "Other"][i % 4]! }));
  const zones: WorkflowZone[] = [];
  const zoneOf: Record<number, string> = {};
  let at = 1;
  (o.zones ?? []).forEach((size, z) => {
    zones.push({ key: `z${z}`, name: `Zone ${z + 1}`, note: "one after the other" });
    for (let i = 0; i < size && at < o.steps; i++) zoneOf[at++] = `z${z}`;
    // A loose step between zones keeps them apart.
    if (size > 1) at++;
  });
  const steps: FactoryStep[] = keys.map((status_key, i) => ({
    status_key,
    handler: i % 3 === 0 ? { type: "none" } : { type: "agent", id: `a${i % 5}` },
    instructions: "",
    ...(zoneOf[i] ? { zone_key: zoneOf[i] } : {}),
    ...(o.skip?.[i] ? { lane_keys: lanes.filter((l) => !o.skip![i]!.includes(l.key)).map((l) => l.key) } : {}),
    ...(o.gate?.includes(i) ? { gate: "checks" as const } : {}),
  }));
  for (const [from, to] of o.back ?? []) steps[from]!.back_status_key = keys[to];
  return {
    id: "wf",
    workspace_id: "ws",
    name: "Fixture",
    description: "",
    is_default: false,
    owner_id: null,
    project_ids: [],
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    lanes,
    zones,
    steps: [
      { status_key: "backlog", handler: { type: "none" }, instructions: "" },
      ...steps,
      { status_key: "blocked", handler: { type: "none" }, instructions: "" },
      { status_key: "done", handler: { type: "none" }, instructions: "" },
      { status_key: "cancelled", handler: { type: "none" }, instructions: "" },
    ],
  };
}

export const statusOf =
  (names: string[] = [], missing: string[] = []) =>
  (key: string): StatusInfo => ({
    name: names[Number(key.slice(1))] ?? key,
    category: "started",
    color: null,
    icon: null,
    missing: missing.includes(key),
  });

export const actorOf = (missing: string[] = []) => (_type: string, id: string): ActorInfo => ({ name: id, missing: missing.includes(id) });
