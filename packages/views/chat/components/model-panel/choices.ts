// What the model panel offers and what a pick saves. Pure, so it is tested alone.
import { providerDisplayName } from "@multica/core/runtimes";
import type { AgentRuntime, RuntimeModel } from "@multica/core/types";
import { buildModelChangeUpdate, type ModelCatalog } from "../../../agents/components/inspector/model-change-cleanup";
import {
  findModelCapabilityEntry,
  thinkingLevelRequiredForProvider,
} from "../../../agents/components/inspector/model-capability";
import { buildRuntimeMachines, runtimeRowLabel } from "../../../runtimes/components/runtime-machines";

export interface ProviderGroup {
  provider: string;
  label: string;
  runtimes: AgentRuntime[];
}

/** One group per provider; those that can answer now come first. */
export function groupProviders(runtimes: readonly AgentRuntime[]): ProviderGroup[] {
  const groups = new Map<string, AgentRuntime[]>();
  for (const runtime of runtimes) {
    const group = groups.get(runtime.provider);
    if (group) group.push(runtime);
    else groups.set(runtime.provider, [runtime]);
  }
  const away = (group: ProviderGroup) => (group.runtimes.some((r) => r.status === "online") ? 0 : 1);
  return [...groups]
    .map(([provider, list]) => ({ provider, label: providerDisplayName(provider), runtimes: list }))
    .sort((a, b) => away(a) - away(b) || a.label.localeCompare(b.label));
}

/** The machine of each runtime, and the runtime too when one machine has two of the provider. */
export function machineLabels(runtimes: readonly AgentRuntime[], currentUserId: string | null): Map<string, string> {
  const labels = new Map<string, string>();
  for (const machine of buildRuntimeMachines([...runtimes], { now: Date.now(), currentUserId })) {
    for (const runtime of machine.runtimes) {
      const shared = machine.runtimes.filter((r) => r.provider === runtime.provider).length > 1;
      labels.set(runtime.id, shared ? `${runtimeRowLabel(runtime, machine.title)} · ${machine.title}` : machine.title);
    }
  }
  return labels;
}

/** `openrouter/x` belongs to `openrouter`. */
function prefixOf(id: string): string {
  const slash = id.indexOf("/");
  return slash > 0 ? id.slice(0, slash) : "";
}

export interface ModelSection {
  key: string;
  /** Null for a list that needs no title. */
  heading: { kind: "recent" | "all" } | { kind: "prefix"; name: string } | null;
  models: RuntimeModel[];
}

/** Recent picks first, then the catalog grouped by prefix. A search drops the recent ones. */
export function modelSections(
  models: readonly RuntimeModel[],
  query: string,
  recent: readonly string[],
): ModelSection[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = models.filter((m) => words.every((word) => `${m.id} ${m.label}`.toLowerCase().includes(word)));
  const groups = new Map<string, RuntimeModel[]>();
  for (const model of hits) {
    const prefix = prefixOf(model.id);
    const group = groups.get(prefix);
    if (group) group.push(model);
    else groups.set(prefix, [model]);
  }
  const kept = words.length
    ? []
    : recent.flatMap((id) => models.find((m) => m.id === id) ?? []);
  const sections: ModelSection[] = [];
  if (kept.length) sections.push({ key: "recent", heading: { kind: "recent" }, models: kept });
  // Unprefixed models lead: under a prefix title they would read as part of it.
  const ordered = [...groups].sort(([a], [b]) => Number(a !== "") - Number(b !== ""));
  for (const [prefix, group] of ordered) {
    sections.push({
      key: `group:${prefix}`,
      heading: prefix ? { kind: "prefix", name: prefix } : kept.length ? { kind: "all" } : null,
      models: group,
    });
  }
  return sections;
}

/** The first rows of the sections, so a catalog of hundreds draws what is in reach. */
export function firstRows(sections: readonly ModelSection[], limit: number): ModelSection[] {
  const out: ModelSection[] = [];
  let left = limit;
  for (const section of sections) {
    if (left <= 0) break;
    out.push(section.models.length > left ? { ...section, models: section.models.slice(0, left) } : section);
    left -= section.models.length;
  }
  return out;
}

/** The level a model starts with: the agent's, when the model has it. */
export function carriedLevel(level: string, model: RuntimeModel | undefined, provider: string): string {
  if (!model) return level;
  if (model.thinking?.supported_levels.some((l) => l.value === level)) return level;
  return thinkingLevelRequiredForProvider(provider) ? (model.thinking?.default_level ?? "") : "";
}

export interface PickInput {
  agent: { runtime_id: string; thinking_level?: string; service_tier?: string };
  runtime: { id: string; provider: string };
  model: string;
  /** A level set on the panel before the model was picked. */
  level?: string;
  /** A speed tier set on the panel before the model was picked. */
  speed?: string;
  catalog: ModelCatalog;
}

/** The one update a pick sends: runtime, model and effort never travel apart. */
export function buildPickUpdate({ agent, runtime, model, level, speed, catalog }: PickInput): Record<string, string> {
  const wanted = level ?? agent.thinking_level ?? "";
  const tier = speed ?? agent.service_tier ?? "";
  const update: Record<string, string> = buildModelChangeUpdate({
    provider: runtime.provider,
    model,
    thinkingLevel: wanted,
    serviceTier: tier,
    catalog,
  });
  const entry = catalog ? findModelCapabilityEntry(catalog, model, runtime.provider) : undefined;
  if (level !== undefined && update.thinking_level === undefined && entry) update.thinking_level = level;
  if (update.thinking_level === agent.thinking_level && runtime.id === agent.runtime_id) delete update.thinking_level;
  if (speed !== undefined && update.service_tier === undefined && speed !== (agent.service_tier ?? "")) update.service_tier = speed;
  if (runtime.id === agent.runtime_id) return update;
  // Another runtime keeps nothing by default: say what stays.
  return { runtime_id: runtime.id, thinking_level: wanted, service_tier: tier, ...update };
}
