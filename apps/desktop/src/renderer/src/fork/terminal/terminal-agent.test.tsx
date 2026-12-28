import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Agent } from "@multica/core/types";
import { agentForProgram, DriverControls, HandOver } from "./terminal-agent";
import type { LiveTerminal, TerminalStatus } from "./terminal-registry";

const api = vi.hoisted(() => ({ createChatSession: vi.fn(), sendChatMessage: vi.fn() }));
vi.mock("@multica/core/api", () => ({ api }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws" }));
vi.mock("@multica/views/common/actor-avatar", () => ({ ActorAvatar: () => null }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

const burner = { id: "agent-1", name: "Burner" } as Agent;
const terminal = { id: "t-1", hold: vi.fn(), setChat: vi.fn() };
const status = { phase: "running", program: "burner", driver: null, chat: null } as TerminalStatus;
const live = terminal as unknown as LiveTerminal;

const show = (element: ReactElement) =>
  render(<QueryClientProvider client={new QueryClient()}>{element}</QueryClientProvider>);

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
    show(<HandOver terminal={live} status={status} agent={burner} onClose={onClose} />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Test the login" } });
    fireEvent.click(screen.getByRole("button", { name: "Let Burner drive" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const [session, message] = api.sendChatMessage.mock.calls[0]!;
    expect(session).toBe("chat-1");
    expect(message).toMatch(/^Test the login\n/);
    expect(message).toContain("`t-1`, where `burner` is running");
    expect(terminal.setChat).toHaveBeenCalledExactlyOnceWith({ agentId: "agent-1", sessionId: "chat-1" });
  });

  it("keeps the request when the agent could not be reached", async () => {
    api.sendChatMessage.mockRejectedValue(new Error("offline"));
    show(<HandOver terminal={live} status={status} agent={burner} onClose={vi.fn()} />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Test the login" } });
    fireEvent.click(screen.getByRole("button", { name: "Let Burner drive" }));
    await waitFor(() => expect(api.sendChatMessage).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("button", { name: "Let Burner drive" })).toBeEnabled());
    expect(screen.getByRole("textbox")).toHaveValue("Test the login");
    expect(terminal.setChat).not.toHaveBeenCalled();
  });

  it("lets the person take over and hand back", () => {
    const driving = (held: boolean) => ({ ...status, driver: { name: "Burner", held } });
    const { rerender } = render(<DriverControls terminal={live} status={driving(false)} />);
    fireEvent.click(screen.getByRole("button", { name: "Take over" }));
    expect(terminal.hold).toHaveBeenLastCalledWith(true);
    rerender(<DriverControls terminal={live} status={driving(true)} />);
    fireEvent.click(screen.getByRole("button", { name: "Hand back" }));
    expect(terminal.hold).toHaveBeenLastCalledWith(false);
  });
});
