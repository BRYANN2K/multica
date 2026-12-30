import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nProvider } from "@multica/core/i18n/react";
import { runtimeListOptions, runtimeModelsOptions } from "@multica/core/runtimes";
import type { Agent } from "@multica/core/types";
import enAgents from "../../locales/en/agents.json";
import enChat from "../../locales/en/chat.json";
import enCommon from "../../locales/en/common.json";

const updateAgent = vi.hoisted(() => vi.fn());
const allowed = vi.hoisted(() => ({ current: true }));
vi.mock("@multica/core/api", async (original) => ({
  ...(await original<typeof import("@multica/core/api")>()),
  api: { updateAgent },
}));
vi.mock("@multica/core/hooks", async (original) => ({
  ...(await original<typeof import("@multica/core/hooks")>()),
  useWorkspaceId: () => "ws",
}));
vi.mock("@multica/core/auth", () => ({
  useAuthStore: (select: (s: unknown) => unknown) => select({ user: { id: "me" } }),
}));
vi.mock("@multica/core/permissions", () => ({
  useAgentPermissions: () => ({ canEdit: { allowed: allowed.current } }),
}));
vi.mock("../../billing", () => ({ usePaidFeatureErrorMessage: () => (_: unknown, m: string) => m }));

import { ChatModelButton } from "./chat-model-button";

const agent = {
  id: "bot",
  name: "Skippy",
  runtime_id: "rt",
  model: "opus",
  thinking_level: "high",
  service_tier: "",
} as Agent;
const levels = [{ value: "low", label: "Low" }, { value: "high", label: "High" }];
const catalog = {
  supported: true,
  models: [
    { id: "opus", label: "Opus 5.6", thinking: { supported_levels: levels } },
    { id: "haiku", label: "Haiku 5.5" },
  ],
};

function mount(over: Partial<Agent> = {}, status = "online") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(runtimeListOptions("ws").queryKey, [
    { id: "rt", name: "Claude (studio)", provider: "claude", status, owner_id: "me", visibility: "private" },
  ] as never);
  qc.setQueryData(runtimeModelsOptions("rt").queryKey, catalog as never);
  return render(
    <QueryClientProvider client={qc}>
      <I18nProvider locale="en" resources={{ en: { chat: enChat, agents: enAgents, common: enCommon } }}>
        <ChatModelButton agent={{ ...agent, ...over }} />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

const NOTE = "Applies to all of Skippy's next runs, chats and cards.";

describe("ChatModelButton", () => {
  beforeEach(() => {
    updateAgent.mockReset().mockImplementation(async (_id, data) => ({ ...agent, ...data }));
    allowed.current = true;
  });

  it("AC-C3-13: says the change reaches every next run before anything is saved", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Model and effort: Opus 5.6 High" }));
    expect(await screen.findByText(NOTE)).toBeVisible();
    expect(updateAgent).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Haiku 5.5" }));
    // Haiku has no effort levels: the stored one leaves in the same request.
    await waitFor(() =>
      expect(updateAgent).toHaveBeenCalledWith("bot", { model: "haiku", thinking_level: "" }),
    );
    expect(updateAgent).toHaveBeenCalledTimes(1);
  });

  it("changes the effort alone, and shows it while it saves", async () => {
    let finish = (_: unknown) => {};
    updateAgent.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Opus 5.6/ }));
    fireEvent.keyDown(await screen.findByRole("slider", { name: "Effort" }), { key: "ArrowLeft" });
    await waitFor(() => expect(updateAgent).toHaveBeenCalledWith("bot", { thinking_level: "low" }));
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", "Low");
    finish({ ...agent, thinking_level: "low" });
  });

  it("goes back to the CLI setting", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Opus 5.6/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Use CLI setting" }));
    await waitFor(() => expect(updateAgent).toHaveBeenCalledWith("bot", { thinking_level: "" }));
  });

  it("only shows the value to someone who may not edit the bot, or while its computer is off", () => {
    allowed.current = false;
    const { unmount } = mount();
    expect(screen.getByText("Opus 5.6")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    unmount();
    allowed.current = true;
    mount({}, "offline");
    expect(screen.getByText("opus")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
