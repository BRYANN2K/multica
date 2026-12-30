// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Agent, AgentRuntime, RuntimeModel, RuntimeRateLimits } from "@multica/core/types";
import { I18nProvider } from "@multica/core/i18n/react";
import enCommon from "../../../locales/en/common.json";
import enAgents from "../../../locales/en/agents.json";
import enIssues from "../../../locales/en/issues.json";

const catalogs: Record<string, RuntimeModel[]> = {};
const limits: Record<string, RuntimeRateLimits> = {};

vi.mock("@multica/core/runtimes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@multica/core/runtimes")>()),
  isRuntimeUsableForUser: () => true,
  runtimeModelsOptions: (id: string | null) => ({
    queryKey: ["models", id],
    queryFn: async () => ({ supported: true, models: catalogs[id ?? ""] ?? [], unavailableModels: [] }),
    enabled: Boolean(id),
  }),
  runtimeRateLimitsOptions: (id: string) => ({
    queryKey: ["limits", id],
    queryFn: async () => ({ rate_limits: limits[id] ?? null }),
  }),
}));

import { ModelsTab } from "./models-tab";

const text = enAgents.models_tab;
const thinking = { supported_levels: [{ value: "high", label: "High" }], default_level: "high" };
const model = (id: string, label: string, withEffort = true) =>
  ({ id, label, ...(withEffort ? { thinking } : {}) }) as RuntimeModel;
const runtime = (id: string, provider: string, extra: Partial<AgentRuntime> = {}) =>
  ({
    id,
    provider,
    name: `${provider} (Studio)`,
    daemon_id: "mac",
    device_info: "Studio",
    status: "online",
    metadata: { capabilities: ["model-fallback-v1"] },
    ...extra,
  }) as AgentRuntime;

const claude = runtime("rt-claude", "claude");
const codex = runtime("rt-codex", "codex");
const gemini = runtime("rt-gemini", "gemini");
const elsewhere = runtime("rt-cursor", "cursor", { daemon_id: "server" });

function renderTab(config: Record<string, unknown> = {}, own = claude, canEdit = true) {
  const onSave = vi.fn(async (_updates: Record<string, unknown>) => {});
  const agent = {
    id: "agent",
    runtime_id: own.id,
    model: "opus",
    thinking_level: "high",
    runtime_config: { other: 1, ...config },
  } as unknown as Agent;
  render(
    <I18nProvider locale="en" resources={{ en: { common: enCommon, agents: enAgents, issues: enIssues } }}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ModelsTab
          agent={agent}
          runtime={own}
          runtimes={[own, codex, gemini, elsewhere]}
          currentUserId="me"
          canEdit={canEdit}
          onSave={onSave}
        />
      </QueryClientProvider>
    </I18nProvider>,
  );
  return onSave;
}

const gpt = { provider: "codex", model: "gpt", thinking_level: "high" };
const saved = (onSave: ReturnType<typeof renderTab>) =>
  onSave.mock.calls[0]?.[0].runtime_config as Record<string, unknown>;

beforeEach(() => {
  catalogs["rt-claude"] = [model("opus", "Opus"), model("sonnet", "Sonnet")];
  catalogs["rt-codex"] = [model("gpt", "GPT")];
  catalogs["rt-gemini"] = [model("flash", "Flash", false)];
});
afterEach(() => {
  cleanup();
  for (const key of Object.keys(limits)) delete limits[key];
});

describe("ModelsTab", () => {
  it("offers only the tools of the agent's machine and keeps the other settings", async () => {
    const onSave = renderTab();
    fireEvent.click(screen.getByRole("button", { name: text.add }));
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual(["Claude", "Codex", "Gemini"]);
    fireEvent.click(items[1]!);
    expect(saved(onSave)).toMatchObject({
      other: 1,
      fallbacks: [{ provider: "codex", model: "", thinking_level: "" }],
    });
  });

  it("changes a backup's model and effort from the tool's own list", async () => {
    const onSave = renderTab({ fallbacks: [{ ...gpt, thinking_level: "" }] });
    await screen.findByText("GPT");
    fireEvent.click(await screen.findByRole("button", { name: `Thinking · ${enAgents.pickers.thinking_default}` }));
    // The last one is the option; the first is the agent's own effort.
    await waitFor(() => expect(screen.getAllByText("High").length).toBeGreaterThan(1));
    fireEvent.click(screen.getAllByText("High").at(-1)!);
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(saved(onSave).fallbacks).toEqual([gpt]);
  });

  it("says a model without effort levels has none to choose", async () => {
    renderTab({ fallbacks: [{ provider: "gemini", model: "flash", thinking_level: "" }] });
    await screen.findByText("Flash");
    expect(screen.getByText(text.effort_included)).toBeTruthy();
  });

  it("removes a row and saves a condition", () => {
    const onSave = renderTab({ fallbacks: [gpt] });
    fireEvent.click(screen.getByRole("button", { name: "Remove gpt" }));
    expect(saved(onSave)).toMatchObject({ other: 1, fallbacks: [] });
    fireEvent.click(screen.getByRole("switch", { name: text.when_refusal }));
    expect(onSave.mock.calls[1]?.[0].runtime_config).toMatchObject({
      fallbacks: [gpt],
      fallback_on: { quota: true, refusal: true },
    });
  });

  it("warns about a shared account, a missing model and a missing tool", async () => {
    renderTab({
      fallbacks: [
        { provider: "claude", model: "sonnet", thinking_level: "" },
        { provider: "codex", model: "gone", thinking_level: "" },
        { provider: "cursor", model: "auto", thinking_level: "" },
      ],
    });
    expect(screen.getAllByText(/^Same .* account as above/)).toHaveLength(1);
    expect(await screen.findByText(text.model_missing)).toBeTruthy();
    expect(screen.getByText(text.not_installed)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Remove / })).toHaveLength(3);
  });

  it("shows which model takes over while a quota is empty", async () => {
    limits["rt-claude"] = {
      plan_type: "", status: "rejected", observed_at: new Date().toISOString(),
      windows: [{ kind: "session", window_minutes: 300, status: "rejected", resets_at: new Date(Date.now() + 3_600_000).toISOString() }],
    };
    renderTab({ fallbacks: [gpt] });
    expect(await screen.findByText(/^Quota empty until/)).toBeTruthy();
    expect(screen.getByText(text.takes_over)).toBeTruthy();
  });

  it("says the list has no effect on an older daemon", () => {
    renderTab({ fallbacks: [gpt] }, runtime("rt-claude", "claude", { metadata: {} }));
    expect(screen.getByText(/older version of Multica/)).toBeTruthy();
  });

  it("is read-only without the right to edit", () => {
    renderTab({ fallbacks: [gpt] }, claude, false);
    expect(screen.queryByRole("button", { name: text.add })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remove / })).toBeNull();
  });
});
