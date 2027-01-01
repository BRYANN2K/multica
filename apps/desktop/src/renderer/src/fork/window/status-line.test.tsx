import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { I18nProvider } from "@multica/core/i18n/react";
import { projectResourcesOptions } from "@multica/core/projects";
import { usePlanStore } from "@multica/core/projects/plan-store";
import { RESOURCES } from "@multica/views/locales";
import { useWorkbenchStore } from "../shared/workbench-store";
import { StatusLine } from "./status-line";

const host = vi.hoisted(() => ({ readBranches: vi.fn() }));
vi.mock("@multica/views/projects/plan", () => ({ usePlanHost: () => host }));
vi.mock("@multica/core/paths", async (original) => ({
  ...(await original<object>()),
  useCurrentWorkspace: () => ({ id: "ws" }),
  useWorkspacePaths: () => ({ inbox: () => "/inbox" }),
}));
vi.mock("@multica/core/permissions", async (original) => ({ ...(await original<object>()), useIsGuest: () => true }));
vi.mock("@multica/ui/components/ui/sidebar", () => ({ useSidebar: () => ({ isCompact: true }) }));
vi.mock("@multica/views/layout", () => ({
  RealtimeConnectionStatus: () => "connected",
  TrialStatus: () => null,
  useOwnOfflineRunsAlert: () => ({ href: "/runs", label: "offline" }),
}));
vi.mock("@multica/views/navigation", () => ({ AppLink: "a" }));
vi.mock("@multica/views/runtimes", () => ({}));
vi.mock("@/components/update-notification", () => ({ UpdateRailEntry: () => "update" }));

it("reads only the configured repository and hides cached, zero and out-of-context counts", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  const switchTo = (projectId: string) => useWorkbenchStore.setState({ context: { projectId, title: "", repoUrls: [], localDirs: [] } });
  const resources = ["first", "second"].map((name) => ({
    resource_type: "github_repo", resource_ref: { url: `https://github.com/acme/${name}` },
  }));
  for (const id of ["a", "b"]) {
    client.setQueryData(projectResourcesOptions("ws", id).queryKey, { resources, total: resources.length } as never);
  }
  switchTo("a");
  usePlanStore.setState({ pipelines: {} });
  const configure = (text: string) => usePlanStore.getState().setPipeline("ws", "a", "acme/second", text);
  host.readBranches.mockImplementation(async (_repo, [first, next]) => ({
    branches: [{ name: first }, { name: next, behind: { pulls: [], others: first === "topic" ? 2 : 0 } }],
  }));
  const view = render(
    <QueryClientProvider client={client}>
      <I18nProvider locale="en" resources={RESOURCES}><StatusLine /></I18nProvider>
    </QueryClientProvider>,
  );
  expect(host.readBranches).not.toHaveBeenCalled();
  for (const text of ["x, x", "bad..ref, target", "topic"]) act(() => configure(text));
  expect(host.readBranches).not.toHaveBeenCalled();
  act(() => configure("topic, target"));
  expect(await screen.findByText("2 ahead of target")).toBeTruthy();
  expect(host.readBranches).toHaveBeenCalledWith("acme/second", ["topic", "target"]);
  act(() => switchTo("b"));
  expect(screen.queryByText(/ahead of/)).toBeNull();
  act(() => switchTo("a"));
  expect(screen.getByText("2 ahead of target")).toBeTruthy();
  act(() => configure(""));
  expect(screen.queryByText(/ahead of/)).toBeNull();
  expect(host.readBranches).toHaveBeenCalledTimes(1);
  act(() => configure("equal, target"));
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect(host.readBranches).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(/ahead of/)).toBeNull();
  for (const label of ["connected", "offline", "update"]) expect(view.container.textContent).toContain(label);
  view.unmount();
  client.clear();
});
