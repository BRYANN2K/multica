import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createChatStore, registerChatStore } from "@multica/core/chat";
import { setCurrentWorkspace } from "@multica/core/platform";
import type { StorageAdapter } from "@multica/core/types";
import { useChatController } from "./use-chat-controller";

// A project's own discussion: left out of the list, opened by its address.
const h = vi.hoisted(() => ({
  session: {} as Record<string, unknown>,
  project: {} as Record<string, unknown>,
}));

vi.mock("@multica/core/api", () => ({
  api: {
    listChatSessions: async () => [],
    getChatSession: async () => h.session,
    getProject: async () => h.project,
  },
  dispatchReasonCode: () => undefined,
}));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws-1" }));
vi.mock("@multica/core/auth", () => ({
  useAuthStore: (selector: (state: { user: { id: string } }) => unknown) =>
    selector({ user: { id: "user-1" } }),
}));
vi.mock("@multica/core/agents", () => ({
  isAgentRuntimeBound: () => false,
  useAgentPresenceDetail: () => ({ availability: "online" }),
  useWorkspaceAgentAvailability: () => "available",
}));
vi.mock("../../common/use-app-foreground", () => ({ useAppForeground: () => true }));
vi.mock("../../i18n", () => ({ useT: () => ({ t: () => "x" }) }));

describe("a project's discussion in Chat", () => {
  let store: ReturnType<typeof createChatStore>;
  let client: QueryClient;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  beforeEach(async () => {
    h.session = { id: "own", agent_id: "lead", project_id: "p1", is_project_main: true, status: "active" };
    h.project = { id: "p1", title: "Shop", chat_session_id: "own", lead_agent_id: "lead" };
    await act(async () => setCurrentWorkspace("acme", "ws-1"));
    const values = new Map<string, string>([["multica:chat:activeSessionId:acme", "own"]]);
    const storage: StorageAdapter = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, value); },
      removeItem: (key) => { values.delete(key); },
    };
    store = createChatStore({ storage });
    registerChatStore(store);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  afterEach(async () => {
    cleanup();
    client.clear();
    await act(async () => setCurrentWorkspace(null, null));
  });

  it("stays open under the project's name", async () => {
    const { result } = renderHook(() => useChatController({ isActive: false }), { wrapper });

    await waitFor(() => expect(result.current.projectName).toBe("Shop"));
    expect(result.current.currentSession?.id).toBe("own");
    expect(store.getState().activeSessionId).toBe("own");
    expect(result.current.sessions).toEqual([]);
    expect(result.current.conversation.isReadOnly).toBe(false);
  });

  it("is read only once the project has another lead", async () => {
    h.project = { ...h.project, lead_agent_id: "someone-else" };
    const { result } = renderHook(() => useChatController({ isActive: false }), { wrapper });

    await waitFor(() => expect(result.current.conversation.isReadOnly).toBe(true));
  });

  it("still drops an unlisted session that is not a project's", async () => {
    h.session = { id: "own", agent_id: "lead", status: "active" };
    renderHook(() => useChatController({ isActive: false }), { wrapper });

    await waitFor(() => expect(store.getState().activeSessionId).toBeNull());
  });
});
