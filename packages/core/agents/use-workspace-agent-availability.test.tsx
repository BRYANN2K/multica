// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { useWorkspaceAgentAvailability } from "./use-workspace-agent-availability";

const listAgents = vi.hoisted(() => vi.fn());
vi.mock("../workspace/queries", () => ({
  agentListOptions: () => ({ queryKey: ["agents"], queryFn: listAgents }),
  memberListOptions: () => ({ queryKey: ["members"], queryFn: async () => [] }),
}));
vi.mock("../hooks", () => ({ useWorkspaceId: () => "ws-1" }));
vi.mock("../auth", () => ({ useAuthStore: (select: (s: { user: { id: string } }) => unknown) => select({ user: { id: "u-1" } }) }));

function read() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderHook(() => useWorkspaceAgentAvailability(), {
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>,
  });
}

describe("useWorkspaceAgentAvailability", () => {
  it("says none only once the list was read and is empty", async () => {
    listAgents.mockResolvedValue([]);
    const { result } = read();
    await waitFor(() => expect(result.current).toBe("none"));
  });

  it("says the list could not be read, not that there is no agent", async () => {
    listAgents.mockRejectedValue(new Error("500"));
    const { result } = read();
    await waitFor(() => expect(result.current).toBe("error"));
  });
});
