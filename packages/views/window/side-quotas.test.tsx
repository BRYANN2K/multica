import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { runtimeListOptions, workspaceRuntimeRateLimitsOptions } from "@multica/core/runtimes/queries";
import type { AgentRuntime, RuntimeRateLimits } from "@multica/core/types";
import { agentListOptions } from "@multica/core/workspace/queries";
import { NavigationProvider } from "../navigation";
import { renderWithI18n } from "../test/i18n";
import { SideQuotas } from "./side-quotas";

const waiting = vi.hoisted(() => vi.fn());
vi.mock("../layout/panels/team-status", () => ({ useOwnOfflineRunsAlert: waiting }));
vi.mock("@multica/core/auth", () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { id: "me" } }) }));

function runtime(id: string, host = "Alpha", more: Partial<AgentRuntime> = {}): AgentRuntime {
  return {
    id, workspace_id: "ws", daemon_id: host, name: `${id} (${host})`, runtime_mode: "local", provider: id,
    launch_header: "", status: "online", device_info: host, metadata: {}, owner_id: "me", visibility: "private",
    last_seen_at: null, created_at: "", updated_at: "", ...more,
  };
}

function report(used?: number, reset = 20): RuntimeRateLimits {
  return {
    plan_type: "", observed_at: new Date().toISOString(), status: "",
    windows: [{ label: "Pool", kind: "other", window_minutes: 43, used_percent: used,
      resets_at: new Date(Date.now() + reset * 60_000).toISOString(), status: "" }],
  };
}

function mount(list: AgentRuntime[], reports: Record<string, RuntimeRateLimits> = {}, wsId = "ws") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnMount: false } } });
  const update = (rows: AgentRuntime[]) => qc.setQueryData(runtimeListOptions(wsId).queryKey, rows);
  update(list);
  qc.setQueryData(workspaceRuntimeRateLimitsOptions(wsId).queryKey, { rate_limits: reports });
  qc.setQueryData(agentListOptions(wsId).queryKey, []);
  const nav = { push: vi.fn(), pathname: "/acme", searchParams: new URLSearchParams(), getShareableUrl: (p: string) => p };
  const view = renderWithI18n(
    <QueryClientProvider client={qc}>
      <WorkspaceSlugProvider slug="acme">
        <NavigationProvider value={nav as never}><SideQuotas wsId={wsId} guest={false} /></NavigationProvider>
      </WorkspaceSlugProvider>
    </QueryClientProvider>,
  );
  return { ...view, update };
}

beforeEach(() => {
  localStorage.clear();
  waiting.mockReset();
});

describe("SideQuotas", () => {
  it("does not even mount query hooks for guests", () => {
    expect(renderWithI18n(<SideQuotas wsId="ws" guest />).container).toBeEmptyDOMElement();
    expect(waiting).not.toHaveBeenCalled();
  });

  it("offers setup when there are no machines", () => {
    mount([]);
    expect(screen.getByRole("link", { name: "Add a machine" })).toHaveAttribute("href", "/acme/runtimes");
  });

  it("orders by remaining, reset and label, preserves zero and shows all pools on click", async () => {
    const reports = { B: report(80, 5), A: report(80, 10), C: report(100), D: report(), E: report(70, -5) };
    reports.C.windows.push({ kind: "other", label: "More", window_minutes: 83, status: "", used_percent: 100 });
    mount(Object.keys(reports).map((id) => runtime(id)), reports);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText("Alpha")).toBeTruthy();
    expect(screen.getAllByRole("button").slice(1).map((el) => el.textContent)).toEqual(["C0%", "B20%", "A20%", "DQuota unknown", "EReset"]);
    fireEvent.click(screen.getByRole("button", { name: /C 0%/ }));
    const popup = await screen.findByRole("dialog");
    expect(popup).toHaveTextContent("Pool · 43m");
    expect(popup).toHaveTextContent("More · 83m");
    expect(popup).toHaveTextContent(/Resets /);
  });

  it("remembers a stable machine per workspace and falls back after removal", async () => {
    const list = [runtime("one"), runtime("two", "Beta"), runtime("three", "Gamma")];
    const view = mount(list);
    const select = screen.getByRole<HTMLSelectElement>("combobox");
    fireEvent.change(select, { target: { value: select.options[1]!.value } });
    view.unmount();
    const other = mount(list, {}, "second");
    expect(screen.getByRole("combobox")).toHaveAttribute("title", "Alpha");
    other.unmount();
    const next = mount(list.toReversed());
    expect(screen.getByRole("combobox")).toHaveAttribute("title", "Beta");
    act(() => { next.update([list[2]!, list[0]!]); });
    await waitFor(() => expect(screen.getByRole("combobox")).toHaveAttribute("title", "Alpha"));
  });

  it("keeps owners apart and lists only online runtimes without data in the drawer", async () => {
    mount([runtime("mine"), runtime("down", "Alpha", { status: "offline" }), runtime("other", "Alpha", { owner_id: "someone" })]);
    expect(screen.getAllByRole("option")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Unmeasured · 1" }));
    expect(await screen.findByText("mine")).toBeTruthy();
    expect(screen.queryByText("down")).toBeNull();
    expect(screen.queryByText("other")).toBeNull();
  });

  it("keeps the most constrained quota visible when folded", () => {
    mount([runtime("one"), runtime("two")], { one: report(12), two: report(99) });
    fireEvent.click(screen.getByRole("button", { name: "Runtime quota" }));
    expect(screen.getByText("two · 1% left")).toBeTruthy();
  });

  it("prioritizes blocked runs when folded", () => {
    waiting.mockReturnValue({ label: "Run blocked", href: "/acme/runtimes" });
    mount([runtime("one")], { one: report(100) });
    fireEvent.click(screen.getByRole("button", { name: "Runtime quota" }));
    expect(screen.getByRole("link", { name: "Run blocked" })).toHaveAttribute("href", "/acme/runtimes");
  });
});
