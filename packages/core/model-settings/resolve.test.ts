// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { FactoryStep, ModelSetting } from "../types";
import { modelStepInputs } from "./mutations";
import { closestSetting, modelClashes, runRows, sameModel, stepChoice } from "./resolve";

const set = (model: string, over: Partial<ModelSetting> = {}): ModelSetting => ({
  provider: "tool-a",
  model,
  thinking_level: "",
  ...over,
});
const step = (key: string, over: Partial<FactoryStep> = {}): FactoryStep => ({
  status_key: key,
  handler: { type: "agent", id: `agent-of-${key}` },
  instructions: "",
  ...over,
});

describe("closestSetting", () => {
  it("takes the most precise level set, in every combination", () => {
    const order = ["run", "task", "lane", "step"] as const;
    for (let mask = 0; mask < 16; mask++) {
      const levels = Object.fromEntries(order.map((level, i) => [level, mask & (1 << i) ? set(level) : undefined]));
      const expected = order.find((_, i) => mask & (1 << i));
      const got = closestSetting(levels);
      expect(got.source).toBe(expected ?? "agent");
      expect(got.setting?.model).toBe(expected);
    }
  });

  it("does not mix fields between levels", () => {
    const choice = stepChoice(
      step("s", { model_setting: set("big", { thinking_level: "high", fallbacks: [set("spare")] }), lane_models: { fast: set("small") } }),
      "fast",
    );
    expect(choice.setting).toEqual(set("small"));
    expect(runRows(choice, set("own", { fallbacks: [set("own-spare")] })).map((r) => r.model)).toEqual(["small"]);
  });
});

describe("runRows", () => {
  const own = set("own", { fallbacks: [set("own-spare")] });

  it("is the agent's own list when nothing is set", () => {
    expect(runRows({ source: "agent" }, own).map((r) => r.model)).toEqual(["own", "own-spare"]);
  });

  it("goes on with the agent's own only when the setting says so", () => {
    const chosen = set("one", { fallbacks: [set("own-spare")], on_exhausted: "agent" });
    expect(runRows({ source: "step", setting: chosen }, own).map((r) => r.model)).toEqual(["one", "own-spare", "own"]);
    expect(runRows({ source: "step", setting: { ...chosen, on_exhausted: "ask" } }, own).map((r) => r.model)).toEqual(["one", "own-spare"]);
  });
});

it("reads a dated id as its model, and a default as possibly the same", () => {
  expect(sameModel(set("big-20260101"), set("big"))).toBe(true);
  expect(sameModel(set("big"), set(""))).toBe(true);
  expect(sameModel(set("big"), set("small"))).toBe(false);
  expect(sameModel(set("big"), set("big", { provider: "tool-b" }))).toBe(false);
});

// Lanes and steps named and ordered as a workspace might: nothing is read from them.
describe.each([1, 2, 7])("modelClashes with %i lanes", (count) => {
  const lanes = Array.from({ length: count }, (_, i) => ({ key: `voie-${i}`, name: `Дорожка ${i}` }));
  const last = lanes[count - 1]!.key;
  const steps = [
    step("écrire", { code_role: "write", model_setting: set("big") }),
    step("確認", { code_role: "check", model_setting: set("big", { fallbacks: [set("other")] }) }),
    step("проверка", { code_role: "check", lane_models: { [last]: set("big") }, model_setting: set("other") }),
    step("ailleurs", { model_setting: set("big") }),
  ];

  it("names the lanes and steps planned on the writer's model", () => {
    const clashes = modelClashes({ steps, lanes }, () => set("own"));
    expect(clashes.map((c) => c.laneKey)).toEqual(lanes.map((l) => l.key));
    expect(clashes[count - 1]).toEqual({ laneKey: last, steps: ["確認", "проверка"], covered: false });
    if (count > 1) expect(clashes[0]).toEqual({ laneKey: "voie-0", steps: ["確認"], covered: true });
  });
});

it("says nothing without a step marked as writing", () => {
  expect(modelClashes({ steps: [step("a", { code_role: "check" })], lanes: [] }, () => set("own"))).toEqual([]);
});

it("writes only the model fields a change names", () => {
  const steps = [step("a", { view: "changes", lane_keys: ["x"], model_setting: set("kept") }), step("b")];
  const [a, b] = modelStepInputs(steps, { b: { model_setting: null } });
  expect(a).not.toHaveProperty("model_setting");
  expect(a).not.toHaveProperty("view");
  expect(a).not.toHaveProperty("lane_keys");
  expect(b).toMatchObject({ status_key: "b", model_setting: {} });
});
