// @vitest-environment node
import { describe, expect, it } from "vitest";
import { parseWithFallback } from "../api/schema";
import {
  AgentTaskSchema,
  AppConfigSchema,
  IssueModelSettingsSchema,
  IssueWorkflowSchema,
} from "../api/schemas";

const workflow = {
  id: "w",
  workspace_id: "ws",
  name: "Atelier",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

describe("model setting responses", () => {
  it("reads an end it does not know as waiting, and keeps the rest", () => {
    const parsed = IssueModelSettingsSchema.parse({
      issue_id: "i",
      status_key: "s",
      settings: { s: { provider: "tool", model: "m", on_exhausted: "sleep", fallbacks: "none" } },
    });
    expect(parsed.settings.s).toMatchObject({ provider: "tool", thinking_level: "", on_exhausted: "wait" });
    expect(parsed.settings.s?.fallbacks).toBeUndefined();
  });

  it("degrades a malformed answer to no settings", () => {
    const fallback = { issue_id: "i", status_key: "", settings: {} };
    expect(parseWithFallback({ settings: [1] }, IssueModelSettingsSchema, fallback, { endpoint: "t" })).toEqual(fallback);
  });

  it("drops a malformed model field without losing the step or the run", () => {
    const parsed = IssueWorkflowSchema.parse({
      ...workflow,
      steps: [{ status_key: "s", model_setting: 3, lane_models: { a: null }, code_role: 1 }],
    });
    expect(parsed.steps[0]).toMatchObject({ status_key: "s" });
    expect(parsed.steps[0]?.model_setting).toBeUndefined();
    expect(parsed.steps[0]?.lane_models).toBeUndefined();
    const task = AgentTaskSchema.parse({ id: "t", run_model: { ran: "nope", switches: {} } });
    expect(task.run_model).toEqual({});
    expect(AgentTaskSchema.parse({ id: "t", run_model: "x" }).run_model).toBeUndefined();
  });

  it("fails closed on a server that does not say it keeps settings", () => {
    expect(AppConfigSchema.parse({}).model_settings_supported).toBe(false);
  });
});
