import type { AgentRuntime, RuntimeRateLimits } from "../types";

// Backup models of an agent. The list lives in `agent.runtime_config`, a free
// object the server stores and hands to the daemon untouched, beside keys other
// tools own. The daemon reads the same shape in
// `server/internal/daemon/model_fallback.go`; keep both in sync.

export interface ModelRow {
  provider: string;
  model: string;
  thinking_level: string;
}

export const FALLBACK_CONDITIONS = ["quota", "outage", "access", "refusal"] as const;
export type FallbackCondition = (typeof FALLBACK_CONDITIONS)[number];

/** The daemon stops reading after this many rows. */
export const MAX_MODEL_FALLBACKS = 8;

export interface ModelFallbacks {
  rows: ModelRow[];
  on: Record<FallbackCondition, boolean>;
}

// Another model must not answer what one model declined unless the owner says so.
const DEFAULT_ON: Record<FallbackCondition, boolean> = {
  quota: true,
  outage: true,
  access: true,
  refusal: false,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function parseModelFallbacks(config: unknown): ModelFallbacks {
  const source = isRecord(config) ? config : {};
  const rows = (Array.isArray(source.fallbacks) ? source.fallbacks : [])
    .filter(isRecord)
    .map((row) => ({
      provider: text(row.provider).trim(),
      model: text(row.model),
      thinking_level: text(row.thinking_level),
    }))
    .filter((row) => row.provider !== "")
    .slice(0, MAX_MODEL_FALLBACKS);
  const saved = isRecord(source.fallback_on) ? source.fallback_on : {};
  const on = { ...DEFAULT_ON };
  for (const condition of FALLBACK_CONDITIONS) {
    const value = saved[condition];
    if (typeof value === "boolean") on[condition] = value;
  }
  return { rows, on };
}

/** Returns the config with the list replaced and every other key kept. */
export function withModelFallbacks(
  config: unknown,
  next: ModelFallbacks,
): Record<string, unknown> {
  const { fallbacks: _rows, fallback_on: _on, ...rest } = isRecord(config) ? config : {};
  return { ...rest, fallbacks: next.rows, fallback_on: next.on };
}

/** The list's own keys, for an editor that rewrites the rest of the config. */
export function pickModelFallbackKeys(config: unknown): Record<string, unknown> {
  if (!isRecord(config)) return {};
  const kept: Record<string, unknown> = {};
  if (config.fallbacks !== undefined) kept.fallbacks = config.fallbacks;
  if (config.fallback_on !== undefined) kept.fallback_on = config.fallback_on;
  return kept;
}

const MODEL_FALLBACK_CAPABILITY = "model-fallback-v1";

/** False on a machine whose daemon predates backup models and ignores the list. */
export function runtimeSupportsModelFallback(
  runtime: Pick<AgentRuntime, "metadata"> | null,
): boolean {
  const capabilities = runtime?.metadata?.capabilities;
  return Array.isArray(capabilities) && capabilities.includes(MODEL_FALLBACK_CAPABILITY);
}

/**
 * The tools a backup can use: the ones installed on the agent's own machine,
 * where its work folder is. Custom profiles are left out, because the daemon
 * finds a backup by its tool name.
 */
export function machineTools(
  runtimes: readonly AgentRuntime[],
  runtime: AgentRuntime | null,
): AgentRuntime[] {
  if (!runtime?.daemon_id) return [];
  const byProvider = new Map<string, AgentRuntime>();
  for (const candidate of runtimes) {
    if (candidate.daemon_id !== runtime.daemon_id || candidate.profile_id) continue;
    if (candidate.provider === "qoder_cloud") continue;
    const known = byProvider.get(candidate.provider);
    if (!known || (known.status !== "online" && candidate.status === "online")) {
      byProvider.set(candidate.provider, candidate);
    }
  }
  return [...byProvider.values()].sort((a, b) => a.provider.localeCompare(b.provider));
}

/**
 * When a model's quota comes back, or null while nothing says it is empty.
 * Same reading as the daemon's `modelLimits.observe`.
 */
export function quotaEmptyUntil(
  limits: RuntimeRateLimits | null | undefined,
  model: string,
  now: number,
): Date | null {
  if (!limits || limits.credits?.has_credits || limits.credits?.unlimited) return null;
  let until: number | null = null;
  for (const window of limits.windows) {
    if (window.label || !window.resets_at) continue;
    const reset = Date.parse(window.resets_at);
    if (!Number.isFinite(reset) || reset <= now) continue;
    const full =
      window.status === "rejected" ||
      (!window.status &&
        (window.used_percent ?? 0) >= 100 &&
        (!limits.status || limits.status === "rejected"));
    if (!full) continue;
    const family =
      window.kind === "weekly_opus" ? "opus" : window.kind === "weekly_sonnet" ? "sonnet" : "";
    if (!model.toLowerCase().includes(family)) continue;
    if (until === null || reset > until) until = reset;
  }
  return until === null ? null : new Date(until);
}

/**
 * The agent update that saves a new order. The first row is the agent's own
 * runtime, model and effort, so moving a backup there rebinds the agent to that
 * tool. Returns null when it cannot: the tool is not on the machine, or the
 * agent runs a custom profile, which has no backup form to become.
 */
export function modelOrderUpdate(
  runtimeConfig: unknown,
  runtime: AgentRuntime | null,
  tools: readonly AgentRuntime[],
  ownRow: ModelRow,
  next: readonly ModelRow[],
): Record<string, unknown> | null {
  const [first, ...rows] = next;
  if (!first) return null;
  const runtime_config = withModelFallbacks(runtimeConfig, {
    rows,
    on: parseModelFallbacks(runtimeConfig).on,
  });
  if (first === ownRow) return { runtime_config };
  if (!runtime || runtime.profile_id) return null;
  const target =
    first.provider === runtime.provider
      ? runtime
      : tools.find((tool) => tool.provider === first.provider);
  if (!target) return null;
  return {
    ...(target.id === runtime.id ? {} : { runtime_id: target.id }),
    model: first.model,
    thinking_level: first.thinking_level,
    service_tier: "",
    runtime_config,
  };
}
