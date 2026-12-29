import { describe, expect, it } from "vitest";
import type { AgentRuntime, RuntimeRateLimits, RuntimeRateLimitWindow } from "../types";
import {
  machineTools,
  modelOrderUpdate,
  parseModelFallbacks,
  pickModelFallbackKeys,
  quotaEmptyUntil,
  runtimeSupportsModelFallback,
  withModelFallbacks,
} from "./model-fallbacks";

const codex = { provider: "codex", model: "gpt", thinking_level: "high" };

describe("model fallbacks", () => {
  it("reads a list and ignores what it cannot use", () => {
    expect(parseModelFallbacks(null)).toEqual({
      rows: [],
      on: { quota: true, outage: true, access: true, refusal: false },
    });
    expect(
      parseModelFallbacks({
        fallbacks: [codex, { model: "no tool" }, "x", { provider: "claude" }],
        fallback_on: { quota: false, refusal: true, outage: "yes" },
      }),
    ).toEqual({
      rows: [codex, { provider: "claude", model: "", thinking_level: "" }],
      on: { quota: false, outage: true, access: true, refusal: true },
    });
  });

  it("keeps the other keys of the configuration", () => {
    const next = withModelFallbacks(
      { mode: "local", fallbacks: [] },
      { rows: [codex], on: parseModelFallbacks({}).on },
    );
    expect(next).toMatchObject({ mode: "local", fallbacks: [codex] });
    expect(pickModelFallbackKeys(next)).toEqual({
      fallbacks: [codex],
      fallback_on: next.fallback_on,
    });
  });

  it("offers one of each tool on the agent's machine", () => {
    const rt = (id: string, provider: string, extra: Partial<AgentRuntime> = {}) =>
      ({ id, provider, daemon_id: "mac", status: "online", metadata: {}, ...extra }) as AgentRuntime;
    const own = rt("1", "claude");
    const tools = machineTools(
      [
        own,
        rt("2", "codex", { status: "offline" }),
        rt("3", "codex"),
        rt("4", "cursor", { daemon_id: "server" }),
        rt("5", "gemini", { profile_id: "p" }),
      ],
      own,
    );
    expect(tools.map((tool) => tool.id)).toEqual(["1", "3"]);
    expect(machineTools([own], null)).toEqual([]);
  });

  it("knows when a daemon is too old", () => {
    expect(runtimeSupportsModelFallback({ metadata: { capabilities: ["rpc-v1"] } })).toBe(false);
    expect(runtimeSupportsModelFallback({ metadata: { capabilities: ["model-fallback-v1"] } })).toBe(true);
    expect(runtimeSupportsModelFallback(null)).toBe(false);
  });

  it("reads an empty quota the way the daemon does", () => {
    const now = Date.parse("2026-01-01T12:00:00Z");
    const later = "2026-01-01T18:00:00Z";
    const limits = (
      window: Partial<RuntimeRateLimitWindow>,
      extra: Partial<RuntimeRateLimits> = {},
    ): RuntimeRateLimits => ({
      plan_type: "",
      status: "",
      observed_at: later,
      windows: [{ kind: "session", window_minutes: 300, status: "rejected", resets_at: later, ...window }],
      ...extra,
    });
    expect(quotaEmptyUntil(limits({}), "claude-opus", now)?.toISOString()).toBe("2026-01-01T18:00:00.000Z");
    expect(quotaEmptyUntil(limits({ kind: "weekly_opus" }), "claude-opus", now)).not.toBeNull();
    expect(quotaEmptyUntil(limits({ status: "", used_percent: 100 }), "gpt", now)).not.toBeNull();
    expect(quotaEmptyUntil(limits({ kind: "weekly_opus" }), "claude-sonnet", now)).toBeNull();
    expect(quotaEmptyUntil(limits({ resets_at: "2026-01-01T11:00:00Z" }), "claude-opus", now)).toBeNull();
    expect(quotaEmptyUntil(limits({ status: "", used_percent: 101 }, { status: "allowed" }), "gpt", now)).toBeNull();
    expect(quotaEmptyUntil(limits({}, { credits: { has_credits: true, unlimited: false, balance: "5" } }), "gpt", now)).toBeNull();
    expect(quotaEmptyUntil(null, "gpt", now)).toBeNull();
  });

  it("rebinds the agent when a backup becomes the first choice", () => {
    const runtime = { id: "rt-claude", provider: "claude", daemon_id: "mac" } as AgentRuntime;
    const tools = [runtime, { id: "rt-codex", provider: "codex", daemon_id: "mac" } as AgentRuntime];
    const own = { provider: "claude", model: "opus", thinking_level: "high" };
    const sonnet = { provider: "claude", model: "sonnet", thinking_level: "" };
    const config = { other: 1, fallbacks: [codex, sonnet], fallback_on: { refusal: true } };
    const order = (next: (typeof own)[], rt = runtime) => modelOrderUpdate(config, rt, tools, own, next);

    expect(order([codex, own, sonnet])).toMatchObject({
      runtime_id: "rt-codex", model: "gpt", thinking_level: "high", service_tier: "",
      runtime_config: { other: 1, fallbacks: [own, sonnet], fallback_on: { refusal: true } },
    });
    expect(order([sonnet, own, codex])).not.toHaveProperty("runtime_id");
    expect(Object.keys(order([own, sonnet, codex])!)).toEqual(["runtime_config"]);
    expect(order([codex, own], { ...runtime, profile_id: "p" })).toBeNull();
    expect(order([{ ...codex, provider: "gone" }, own])).toBeNull();
  });
});
