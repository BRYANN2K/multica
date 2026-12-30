// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { AgentRuntime, RuntimeModel } from "@multica/core/types";
import { buildPickUpdate, carriedLevel, firstRows, groupProviders, modelSections } from "./choices";

const runtime = (id: string, provider: string, status = "online") =>
  ({ id, provider, status, name: id }) as AgentRuntime;
const model = (id: string, levels: string[] = []): RuntimeModel =>
  ({
    id,
    label: id,
    thinking: levels.length ? { supported_levels: levels.map((value) => ({ value, label: value })) } : undefined,
  }) as RuntimeModel;

describe("groupProviders", () => {
  it("gives one group per provider, those that can answer first", () => {
    const groups = groupProviders([
      runtime("a", "gemini", "offline"),
      runtime("b", "codex", "offline"),
      runtime("c", "codex"),
      runtime("d", "claude"),
    ]);
    expect(groups.map((g) => [g.provider, g.runtimes.length])).toEqual([["claude", 1], ["codex", 2], ["gemini", 1]]);
  });
});

describe("modelSections", () => {
  const models = [model("open/big"), model("plain"), model("open/small")];
  const ids = (query: string, recent: string[]) =>
    modelSections(models, query, recent).map((s) => [s.key, s.models.map((m) => m.id)]);

  it("puts recent picks first, then unprefixed models, then each prefix", () => {
    expect(ids("", ["open/small", "gone"])).toEqual([
      ["recent", ["open/small"]],
      ["group:", ["plain"]],
      ["group:open", ["open/big", "open/small"]],
    ]);
  });

  it("matches every word and leaves the recent ones out of a search", () => {
    expect(ids("small open", ["open/big"])).toEqual([["group:open", ["open/small"]]]);
  });

  it("draws only the rows asked for", () => {
    expect(firstRows(modelSections(models, "", []), 2).flatMap((s) => s.models)).toHaveLength(2);
  });
});

describe("a pick", () => {
  const agent = { runtime_id: "rt", thinking_level: "high", service_tier: "" };
  const catalog = [model("keeps", ["low", "high"]), model("drops")];
  const pick = (over: Partial<Parameters<typeof buildPickUpdate>[0]>) =>
    buildPickUpdate({ agent, runtime: { id: "rt", provider: "claude" }, model: "keeps", catalog, ...over });

  it("keeps the level when the new model has it, and clears it otherwise", () => {
    expect(pick({})).toEqual({ model: "keeps" });
    expect(pick({ model: "drops" })).toEqual({ model: "drops", thinking_level: "" });
  });

  it("sends a level set before picking", () => {
    expect(pick({ level: "low" })).toEqual({ model: "keeps", thinking_level: "low" });
  });

  it("sends runtime, model and effort together when the runtime changes", () => {
    expect(pick({ runtime: { id: "other", provider: "codex" } })).toEqual({
      runtime_id: "other",
      model: "keeps",
      thinking_level: "high",
      service_tier: "",
    });
  });

  it("starts a model with the agent's level only if it has it", () => {
    expect(carriedLevel("high", catalog[0], "claude")).toBe("high");
    expect(carriedLevel("high", catalog[1], "claude")).toBe("");
  });
});
