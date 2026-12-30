import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@multica/core/i18n/react";
import { RESOURCES } from "@multica/views/locales";
import type { Agent } from "@multica/core/types";
import { DriverControls, HandOver } from "../shared/agent-control";
import { agentForProgram, handOverMessage } from "./terminal-agent";

const api = vi.hoisted(() => ({ createChatSession: vi.fn(), sendChatMessage: vi.fn() }));
vi.mock("@multica/core/api", () => ({ api }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws" }));
vi.mock("@multica/views/common/actor-avatar", () => ({ ActorAvatar: () => null }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

const burner = { id: "agent-1", name: "Burner" } as Agent;
const onStarted = vi.fn();
const compose = (task: string) => handOverMessage(task, "t-1", "burner");

const show = (element: ReactElement) =>
  render(element, {
    wrapper: ({ children }) => (
      <I18nProvider locale="en" resources={RESOURCES}>
        <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
      </I18nProvider>
    ),
  });

beforeEach(() => {
  vi.clearAllMocks();
  api.createChatSession.mockResolvedValue({ id: "chat-1", agent_id: "agent-1" });
  api.sendChatMessage.mockResolvedValue({});
});

describe("handing a terminal to an agent", () => {
  it("offers the agent named like the program", () => {
    expect(agentForProgram([burner], "burner")).toBe(burner);
    expect(agentForProgram([burner], "zsh")).toBeNull();
    expect(agentForProgram([burner], "")).toBeNull();
  });

  it("starts a conversation about this very terminal and shows it", async () => {
    const onClose = vi.fn();
    show(<HandOver agent={burner} message={compose} onStarted={onStarted} onClose={onClose} />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Test the login" } });
    fireEvent.click(screen.getByRole("button", { name: "Let Burner drive" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const [session, message] = api.sendChatMessage.mock.calls[0]!;
    expect(session).toBe("chat-1");
    expect(message).toMatch(/^Test the login\n/);
    expect(message).toContain("`t-1`, where `burner` is running");
    expect(onStarted).toHaveBeenCalledExactlyOnceWith({ agentId: "agent-1", sessionId: "chat-1" });
  });

  it("keeps the request when the agent could not be reached", async () => {
    api.sendChatMessage.mockRejectedValue(new Error("offline"));
    show(<HandOver agent={burner} message={compose} onStarted={onStarted} onClose={vi.fn()} />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Test the login" } });
    fireEvent.click(screen.getByRole("button", { name: "Let Burner drive" }));
    await waitFor(() => expect(api.sendChatMessage).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("button", { name: "Let Burner drive" })).toBeEnabled());
    expect(screen.getByRole("textbox")).toHaveValue("Test the login");
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("lets the person take over and hand back", () => {
    const onHold = vi.fn();
    const { rerender } = show(<DriverControls driver={{ name: "Burner", held: false }} onHold={onHold} />);
    fireEvent.click(screen.getByRole("button", { name: "Take over" }));
    expect(onHold).toHaveBeenLastCalledWith(true);
    rerender(<DriverControls driver={{ name: "Burner", held: true }} onHold={onHold} />);
    fireEvent.click(screen.getByRole("button", { name: "Hand back" }));
    expect(onHold).toHaveBeenLastCalledWith(false);
  });
});
