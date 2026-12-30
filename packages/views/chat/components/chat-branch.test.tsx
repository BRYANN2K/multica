import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createChatStore, registerChatStore, useChatStore } from "@multica/core/chat";
import { chatKeys } from "@multica/core/chat/queries";
import type { ChatMessage, ChatSession } from "@multica/core/types";
import { renderWithI18n } from "../../test/i18n";
import { BranchButton, BranchOrigin } from "./chat-branch";

const push = vi.hoisted(() => vi.fn());
const branchChatSession = vi.hoisted(() => vi.fn());
vi.mock("@multica/core/api", () => ({ api: { branchChatSession } }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws-1" }));
vi.mock("@multica/core/paths", async (original) => ({
  ...(await original<typeof import("@multica/core/paths")>()),
  useWorkspacePaths: () => ({ chat: () => "/acme/chat" }),
}));
vi.mock("../../navigation", () => ({ useNavigation: () => ({ pathname: "/acme/chat", push }) }));

const answer = {
  id: "m-2", chat_session_id: "s-1", role: "assistant", content: "Done", task_id: "t-1", created_at: "", can_branch: true,
} as ChatMessage;
const source = { id: "s-1", agent_id: "a-1", title: "Fix the menu" } as ChatSession;
const branched = {
  id: "s-2", agent_id: "a-1", title: "Fix the menu (continued)",
  branched_from: { chat_session_id: "s-1", message_id: "m-2", title: "Fix the menu", preview: "Done" },
} as ChatSession;

registerChatStore(createChatStore({ storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } }));

let client: QueryClient;
function show(ui: React.ReactElement) {
  renderWithI18n(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient();
  client.setQueryData(chatKeys.sessions("ws-1"), [source]);
  branchChatSession.mockResolvedValue(branched);
  useChatStore.getState().setActiveSession("s-1");
});

describe("BranchButton", () => {
  it("only shows on an answer the server can continue from", () => {
    show(<BranchButton message={{ ...answer, can_branch: false }} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("opens the new chat in place, already listed", async () => {
    show(<BranchButton message={answer} />);
    await userEvent.click(screen.getByRole("button", { name: "Continue from here in a new chat" }));
    await waitFor(() => expect(useChatStore.getState().activeSessionId).toBe("s-2"));
    expect(branchChatSession).toHaveBeenCalledWith("s-1", { message_id: "m-2", title: "Fix the menu (continued)" });
    expect(client.getQueryData<ChatSession[]>(chatKeys.sessions("ws-1"))?.map((s) => s.id)).toEqual(["s-2", "s-1"]);
    expect(push).not.toHaveBeenCalled();
  });

  it("goes to the chat page from a chat the workspace does not have open", async () => {
    useChatStore.getState().setActiveSession("another");
    show(<BranchButton message={answer} />);
    await userEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/acme/chat?session=s-2"));
    expect(useChatStore.getState().activeSessionId).toBe("another");
  });

  it("stays on the chat when the server refuses", async () => {
    branchChatSession.mockRejectedValue(new Error("409"));
    show(<BranchButton message={answer} />);
    await userEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(screen.getByRole("button")).toBeEnabled());
    expect(useChatStore.getState().activeSessionId).toBe("s-1");
  });
});

describe("BranchOrigin", () => {
  it("quotes the answer and leads back to the first chat", async () => {
    useChatStore.getState().setActiveSession("s-2");
    show(<BranchOrigin session={branched} />);
    expect(screen.getByText("Done")).toBeInTheDocument();
    expect(screen.getByText(/files are not taken back/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Open the original" }));
    expect(useChatStore.getState().activeSessionId).toBe("s-1");
  });

  it("says when the first chat is gone", () => {
    show(<BranchOrigin session={{ ...branched, branched_from: { ...branched.branched_from!, unavailable: true, preview: "" } }} />);
    expect(screen.getByText("The original chat was deleted.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
