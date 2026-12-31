import { useRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nProvider } from "@multica/core/i18n/react";
import { runtimeListOptions, runtimeModelsOptions } from "@multica/core/runtimes";
import type { Agent } from "@multica/core/types";
import enAgents from "../../../locales/en/agents.json";
import enChat from "../../../locales/en/chat.json";
import enCommon from "../../../locales/en/common.json";
import enModel from "../../../locales/en/model.json";

const updateAgent = vi.hoisted(() => vi.fn());
const push = vi.hoisted(() => vi.fn());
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
  useAgentPermissions: () => ({ canEdit: { allowed: true } }),
}));
vi.mock("@multica/core/paths", async (original) => ({
  ...(await original<typeof import("@multica/core/paths")>()),
  useWorkspacePaths: () => ({ runtimeDetail: (id: string) => `/acme/runtimes/${id}` }),
}));
vi.mock("../../../navigation", () => ({ useNavigation: () => ({ push }) }));
vi.mock("../../../billing", () => ({ usePaidFeatureErrorMessage: () => (_: unknown, m: string) => m }));

import { ChatModelButton } from "../chat-model-button";
import { ModelPanelHostContext, useComposerPanel } from "./panel-host";

const agent = { id: "bot", name: "Ada", runtime_id: "rt", model: "opus", thinking_level: "high", service_tier: "" } as Agent;
const thinking = { supported_levels: [{ value: "low", label: "Low" }, { value: "high", label: "High" }] };
const claude = {
  supported: true,
  models: [
    { id: "opus", label: "Opus", thinking },
    { id: "sonnet", label: "Sonnet", thinking },
    { id: "haiku", label: "Haiku" },
  ],
};
const codex = { supported: true, models: [{ id: "gpt", label: "GPT", thinking }] };
const runtime = (id: string, provider: string, status = "online") =>
  ({ id, name: `${provider} (studio)`, provider, status, owner_id: "me", visibility: "private" });

const onOpenChange = vi.fn();

function Box() {
  const wrapper = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLTextAreaElement>(null);
  const panel = useComposerPanel({
    inline: true,
    inSession: true,
    wrapperRef: wrapper,
    focusText: () => text.current?.focus(),
    onOpenChange,
  });
  return (
    <ModelPanelHostContext value={panel.host}>
      <div ref={wrapper}>
        <div data-slot="chat-input-surface">
          <textarea ref={text} aria-label="Draft" />
          <div ref={panel.setSlot} />
          <ChatModelButton agent={agent} />
        </div>
      </div>
      <p>elsewhere</p>
      <button type="button" onClick={panel.sent}>Send without a pointer</button>
    </ModelPanelHostContext>
  );
}

async function open() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(runtimeListOptions("ws").queryKey, [
    runtime("rt", "claude"),
    runtime("rt2", "codex"),
    runtime("rt3", "gemini", "offline"),
  ] as never);
  qc.setQueryData(runtimeModelsOptions("rt").queryKey, claude as never);
  qc.setQueryData(runtimeModelsOptions("rt2").queryKey, codex as never);
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={qc}>
      <I18nProvider locale="en" resources={{ en: { chat: enChat, agents: enAgents, common: enCommon, model: enModel } }}>
        <Box />
      </I18nProvider>
    </QueryClientProvider>,
  );
  await user.type(screen.getByRole("textbox", { name: "Draft" }), "keep me");
  await user.click(screen.getByRole("button", { name: "Ada's model, everywhere: Opus High" }));
  await screen.findByRole("tablist", { name: enModel.providers });
  return user;
}

const row = (name: string) => screen.getByRole("button", { name });
const stage = () => within(document.querySelector<HTMLElement>('[data-slot="model-stage"]')!);
const panel = () => document.querySelector('[data-slot="model-panel"]');
/** jsdom has no PointerEvent, so React gets a mouse event under its name. */
const move = (node: Element, clientX: number, clientY: number) =>
  fireEvent(node, new MouseEvent("pointermove", { bubbles: true, clientX, clientY }));

describe("the model panel inside the box", () => {
  beforeEach(() => {
    localStorage.clear();
    onOpenChange.mockClear();
    updateAgent.mockReset().mockImplementation(async (_id, data) => ({ ...agent, ...data }));
  });

  it("looks at other providers without saving anything", async () => {
    const user = await open();
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    expect(screen.queryByText(enModel.new_session, { exact: false })).toBeNull();
    await user.click(screen.getByRole("tab", { name: /Codex/ }));
    expect(screen.getByText(enModel.new_session, { exact: false })).toBeInTheDocument();
    // The effort of a model that is only looked at waits for its pick.
    fireEvent.keyDown(stage().getByRole("slider"), { key: "ArrowLeft" });
    await new Promise((done) => setTimeout(done, 500));
    expect(updateAgent).not.toHaveBeenCalled();
  });

  it("saves runtime, model and effort in one update when a model is picked", async () => {
    const user = await open();
    await user.click(screen.getByRole("tab", { name: /Codex/ }));
    await user.click(row("GPT"));
    expect(updateAgent).toHaveBeenCalledTimes(1);
    expect(updateAgent).toHaveBeenCalledWith("bot", {
      runtime_id: "rt2",
      model: "gpt",
      thinking_level: "high",
      service_tier: "",
    });
  });

  it("goes through the models with the keys, picks with Enter and folds with Escape", async () => {
    const user = await open();
    expect(row("Opus")).toHaveFocus();
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(row("Haiku")).toHaveFocus();
    await user.keyboard("{ArrowUp}{Enter}");
    await waitFor(() => expect(updateAgent).toHaveBeenCalledWith("bot", { model: "sonnet" }));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(panel()).toBeNull());
    const draft = screen.getByRole("textbox", { name: "Draft" });
    expect(draft).toHaveFocus();
    expect(draft).toHaveValue("keep me");
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it("folds on a click outside the box", async () => {
    const user = await open();
    await user.click(screen.getByText("elsewhere"));
    await waitFor(() => expect(panel()).toBeNull());
    expect(screen.getByRole("textbox", { name: "Draft" })).toHaveValue("keep me");
  });

  it("folds when the message leaves, without taking the keyboard", async () => {
    await open();
    screen.getByRole("textbox", { name: "Draft" }).focus();
    // As Enter does in the text: no pointer event says to leave.
    fireEvent.click(screen.getByRole("button", { name: "Send without a pointer" }));
    await waitFor(() => expect(panel()).toBeNull());
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole("textbox", { name: "Draft" })).toHaveValue("keep me");
  });

  it("previews a model only when the pointer really moves", async () => {
    await open();
    // user-event's click has no place on screen: the first event only tells where the pointer is.
    move(row("Opus"), 40, 40);
    move(row("Haiku"), 40, 40);
    expect(stage().queryByText("Haiku")).toBeNull();
    move(row("Haiku"), 40, 52);
    expect(stage().getByText("Haiku")).toBeInTheDocument();
  });

  it("says why a provider cannot answer and leads to its machine", async () => {
    const user = await open();
    await user.click(screen.getByRole("tab", { name: /offline/ }));
    await user.click(screen.getByRole("button", { name: enModel.open_runtime }));
    expect(push).toHaveBeenCalledWith("/acme/runtimes/rt3");
    expect(updateAgent).not.toHaveBeenCalled();
  });
});
