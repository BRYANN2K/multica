import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useDraftChatModel } from "@multica/core/chat/model";
import { chatProjectSessionOptions, chatSessionsOptions } from "@multica/core/chat/queries";
import { configStore } from "@multica/core/config";
import { I18nProvider } from "@multica/core/i18n/react";
import { runtimeListOptions, runtimeModelsOptions } from "@multica/core/runtimes";
import type { Agent } from "@multica/core/types";
import enAgents from "../../locales/en/agents.json";
import enChat from "../../locales/en/chat.json";
import enCommon from "../../locales/en/common.json";
import enModel from "../../locales/en/model.json";

const updateAgent = vi.hoisted(() => vi.fn());
const setChatSessionModel = vi.hoisted(() => vi.fn());
const clearChatSessionModel = vi.hoisted(() => vi.fn());
const allowed = vi.hoisted(() => ({ current: true }));
vi.mock("@multica/core/api", async (original) => ({
  ...(await original<typeof import("@multica/core/api")>()),
  api: { updateAgent, setChatSessionModel, clearChatSessionModel },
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
import { ModelPanelHostContext, type ModelPanelHost } from "./model-panel/panel-host";

const agent = {
  id: "bot",
  name: "Nova",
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

function mount(over: Partial<Agent> = {}, status = "online", compact = false) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(runtimeListOptions("ws").queryKey, [
    { id: "rt", name: "Claude (studio)", provider: "claude", status, owner_id: "me", visibility: "private" },
  ] as never);
  qc.setQueryData(runtimeModelsOptions("rt").queryKey, catalog as never);
  return render(
    <QueryClientProvider client={qc}>
      <I18nProvider locale="en" resources={{ en: { chat: enChat, agents: enAgents, common: enCommon, model: enModel } }}>
        <ChatModelButton agent={{ ...agent, ...over }} compact={compact} />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

const host = (discussionId: string | null): ModelPanelHost => ({
  slot: null,
  inline: false,
  inSession: !!discussionId,
  discussionId,
  contains: () => false,
  focusText: () => {},
  setPhase: () => {},
  whenSent: () => () => {},
});

/** The button under the box of a discussion, its sessions already read. */
function mountDiscussion(discussionId: string | null, kept?: object) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(runtimeListOptions("ws").queryKey, [
    { id: "rt", name: "Claude (studio)", provider: "claude", status: "online", owner_id: "me", visibility: "private" },
  ] as never);
  qc.setQueryData(runtimeModelsOptions("rt").queryKey, catalog as never);
  qc.setQueryData(chatSessionsOptions("ws").queryKey, [{ id: "s1", model_override: kept ?? null }] as never);
  render(
    <QueryClientProvider client={qc}>
      <I18nProvider locale="en" resources={{ en: { chat: enChat, agents: enAgents, common: enCommon, model: enModel } }}>
        <ModelPanelHostContext value={host(discussionId)}>
          <ChatModelButton agent={agent} />
        </ModelPanelHostContext>
      </I18nProvider>
    </QueryClientProvider>,
  );
  return qc;
}

const HAIKU = { agent_id: "bot", provider: "claude", model: "haiku", thinking_level: "", service_tier: "" };
const SENT = { runtime_id: undefined, model: "haiku", thinking_level: "", service_tier: "" };

describe("ChatModelButton in a discussion", () => {
  beforeEach(() => {
    cleanup();
    updateAgent.mockReset().mockImplementation(async (_id, data) => ({ ...agent, ...data }));
    setChatSessionModel.mockReset().mockResolvedValue({});
    clearChatSessionModel.mockReset().mockResolvedValue({});
    allowed.current = true;
    configStore.getState().setChatModelSupported(true);
    useDraftChatModel.setState({ draft: null });
  });
  afterEach(() => configStore.getState().setChatModelSupported(false));

  it("chooses for this discussion and leaves the agent alone", async () => {
    mountDiscussion("s1");
    fireEvent.click(screen.getByRole("button", { name: "Model and effort: Opus 5.6 High" }));
    expect(await screen.findByText(/For this chat only/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Haiku 5.5" }));

    await waitFor(() => expect(setChatSessionModel).toHaveBeenCalledWith("s1", SENT));
    expect(updateAgent).not.toHaveBeenCalled();
  });

  it("shows the discussion's own model and goes back to the agent's", async () => {
    mountDiscussion("s1", HAIKU);
    fireEvent.click(screen.getByRole("button", { name: "Model of this chat: Haiku 5.5" }));
    fireEvent.click(await screen.findByRole("button", { name: "Back to the agent's model" }));

    await waitFor(() => expect(clearChatSessionModel).toHaveBeenCalledWith("s1"));
    expect(updateAgent).not.toHaveBeenCalled();
  });

  it("reads the model of a project's own discussion, which the list leaves out", () => {
    const qc = mountDiscussion("own");
    act(() => {
      qc.setQueryData(chatProjectSessionOptions("ws", "own").queryKey, { id: "own", model_override: HAIKU } as never);
    });
    return waitFor(() =>
      expect(screen.getByRole("button", { name: "Model of this chat: Haiku 5.5" })).toBeInTheDocument(),
    );
  });

  it("writes the agent only when asked to", async () => {
    mountDiscussion("s1", HAIKU);
    fireEvent.click(screen.getByRole("button", { name: /Haiku 5.5/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Make it the agent's model" }));

    await waitFor(() =>
      expect(updateAgent).toHaveBeenCalledWith("bot", { model: "haiku", thinking_level: "", service_tier: "" }),
    );
    await waitFor(() => expect(clearChatSessionModel).toHaveBeenCalledWith("s1"));
  });

  it("keeps the choice until the first message makes the discussion", async () => {
    mountDiscussion(null);
    fireEvent.click(screen.getByRole("button", { name: /Opus 5.6/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Haiku 5.5" }));

    await waitFor(() => expect(useDraftChatModel.getState().draft).toEqual(HAIKU));
    expect(setChatSessionModel).not.toHaveBeenCalled();
    expect(updateAgent).not.toHaveBeenCalled();
  });

  it("on a server without it, changes the agent and says so", () => {
    act(() => configStore.getState().setChatModelSupported(false));
    mountDiscussion("s1", HAIKU);
    expect(screen.getByRole("button", { name: "Nova's model, everywhere: Opus 5.6 High" })).toBeInTheDocument();
  });
});

const NOTE = "Applies to all of Nova's next runs, chats and tasks.";

describe("ChatModelButton", () => {
  beforeEach(() => {
    updateAgent.mockReset().mockImplementation(async (_id, data) => ({ ...agent, ...data }));
    allowed.current = true;
  });

  it("keeps the run control compact and confirms changes to the agent", async () => {
    mount({}, "online", true);
    const trigger = screen.getByRole("button", { name: /everywhere/ });
    expect(trigger).not.toHaveTextContent("everywhere");
    expect(trigger.getAttribute("title")).toContain("everywhere");
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("button", { name: "Haiku 5.5" }));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent(NOTE);
    expect(updateAgent).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(updateAgent).toHaveBeenCalledTimes(1));
  });

  it("AC-C3-13: says the change reaches every next run before anything is saved", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Nova's model, everywhere: Opus 5.6 High" }));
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
    // The list was read above: the computer being off shows the name, not the id.
    expect(screen.getByText("Opus 5.6")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
