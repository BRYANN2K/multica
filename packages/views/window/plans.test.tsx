import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { runtimeListOptions, workspaceRuntimeRateLimitsOptions } from "@multica/core/runtimes/queries";
import type { Agent, AgentRuntime, RuntimeRateLimits } from "@multica/core/types";
import { agentListOptions } from "@multica/core/workspace/queries";
import { NavigationProvider } from "../navigation";
import { renderWithI18n } from "../test/i18n";
import { PlanChip, PlanRings } from "./plans";

vi.mock("@multica/core/auth", () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { id: "me" } }) }));

function runtime(id: string, more: Partial<AgentRuntime> = {}): AgentRuntime {
  return {
    id, workspace_id: "ws", daemon_id: "alpha", name: `${id} (alpha)`, runtime_mode: "local", provider: id,
    launch_header: "", status: "online", device_info: "alpha", metadata: {}, owner_id: "me", visibility: "private",
    last_seen_at: null, created_at: "", updated_at: "", ...more,
  };
}

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function report(used: number[], more: Partial<RuntimeRateLimits> = {}, resetInMinutes = 90): RuntimeRateLimits {
  return {
    plan_type: "", status: "", observed_at: ago(0),
    windows: used.map((used_percent, i) => ({
      kind: i ? "weekly" : "session", window_minutes: 0, used_percent, status: "", resets_at: ago(-resetInMinutes),
    })),
    ...more,
  };
}

const silent = (unavailable: RuntimeRateLimits["unavailable"]) => report([], { unavailable });

function mount(
  runtimes: AgentRuntime[],
  reports: Record<string, RuntimeRateLimits> = {},
  { agents = [], ui = <PlanRings wsId="ws" /> }: { agents?: Partial<Agent>[]; ui?: React.ReactElement } = {},
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnMount: false } } });
  qc.setQueryData(runtimeListOptions("ws").queryKey, runtimes);
  qc.setQueryData(workspaceRuntimeRateLimitsOptions("ws").queryKey, { rate_limits: reports });
  qc.setQueryData(agentListOptions("ws").queryKey, agents as Agent[]);
  const nav = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), pathname: "/acme/inbox", searchParams: new URLSearchParams(), hash: "", getShareableUrl: (path: string) => path };
  return renderWithI18n(
    <QueryClientProvider client={qc}>
      <WorkspaceSlugProvider slug="acme">
        <NavigationProvider value={nav as never}>{ui}</NavigationProvider>
      </WorkspaceSlugProvider>
    </QueryClientProvider>,
  );
}

const rings = () => [...document.querySelectorAll<HTMLElement>('[data-slot="plan-ring"]')];
const fill = (ring: HTMLElement) => ring.querySelector('[data-slot="plan-ring-fill"]');
const number = (ring: HTMLElement) => ring.querySelector('[data-slot="plan-ring-number"]')?.textContent;
async function open() {
  await userEvent.click(screen.getByRole("button", { name: /^Plans:/ }));
  return screen.findByRole("dialog");
}

describe("PlanRings", () => {
  it("renders nothing without a plan", () => {
    // Another member's runtime and a tool that cannot report are not the viewer's plans.
    const { container } = mount([runtime("claude", { owner_id: "someone" }), runtime("opencode")]);
    expect(container).toBeEmptyDOMElement();
  });

  it("fills one ring to the tightest window", () => {
    mount([runtime("claude")], { claude: report([38, 52]) });
    expect(screen.getByRole("button")).toHaveAccessibleName("Plans: Claude 48% left");
    expect(fill(rings()[0]!)).toHaveAttribute("stroke-dasharray", "48 100");
    expect(number(rings()[0]!)).toBeUndefined();
  });

  it("names four and seven plans on one button", () => {
    const ids = ["antigravity", "claude", "codex", "devin", "grok", "opencode", "vibe"];
    const reports = Object.fromEntries(ids.map((id, i) => [id, report([i * 10])]));
    const four = mount(ids.slice(0, 4).map((id) => runtime(id)), reports);
    expect(rings()).toHaveLength(4);
    four.unmount();
    mount(ids.map((id) => runtime(id)), reports);
    expect(rings()).toHaveLength(7);
    expect(screen.getAllByRole("button")).toHaveLength(1);
    for (const name of ["Antigravity 100%", "Claude 90%", "Mistral Vibe 40%", "Opencode 50%"]) {
      expect(screen.getByRole("button").getAttribute("aria-label")).toContain(name);
    }
  });

  it("folds to the plan with the least left", () => {
    mount([runtime("claude"), runtime("codex"), runtime("vibe")], { claude: report([20]), codex: report([95]) });
    expect(rings().filter((ring) => !ring.className.includes("max-xl:hidden")).map((ring) => ring.dataset.plan)).toEqual(["codex"]);
  });

  it("warns and shows the number under the low threshold", () => {
    mount([runtime("claude"), runtime("codex")], { claude: report([70]), codex: report([69]) });
    const [claude, codex] = rings();
    expect(number(claude!)).toBe("30");
    expect(fill(claude!)).toHaveClass("stroke-warning");
    expect(number(codex!)).toBeUndefined();
  });

  it("says a partial limit in words when one pool is used up", () => {
    const pools = report([100, 20]);
    pools.windows[0]!.label = "Pool A";
    pools.windows[1]!.label = "Pool B";
    mount([runtime("antigravity")], { antigravity: pools });
    expect(screen.getByRole("button")).toHaveAccessibleName("Plans: Antigravity Partial limit");
    expect(number(rings()[0]!)).toBe("0");
  });

  it("marks a window past its reset as unknown, never full", async () => {
    const passed = report([10], {}, -5);
    mount([runtime("claude")], { claude: passed });
    expect(screen.getByRole("button")).toHaveAccessibleName("Plans: Claude unknown");
    expect(fill(rings()[0]!)).toBeNull();
    const popup = await open();
    expect(popup).toHaveTextContent("Quota unknown");
    expect(popup.querySelector("[data-slot=plan-window]")).toHaveAttribute("title", "Reset since last report");
    expect(popup).not.toHaveTextContent("%");
  });

  it("keeps the window it knows when only another one passed its reset", () => {
    const partial = report([10, 40]);
    partial.windows[0]!.resets_at = ago(5);
    mount([runtime("claude")], { claude: partial });
    expect(screen.getByRole("button")).toHaveAccessibleName("Plans: Claude 60% left");
  });

  it("says why a signed-out or silent plan has no number", async () => {
    mount([runtime("codex"), runtime("vibe")], { codex: silent("signed_out") });
    const popup = await open();
    expect(within(popup).getByRole("region", { name: "Codex" })).toHaveTextContent("The CLI is signed out.");
    expect(within(popup).getByRole("region", { name: "Mistral Vibe" })).toHaveTextContent("Recorded automatically");
    expect(popup).not.toHaveTextContent("%");
  });

  it("keeps the last reading of an offline machine and shows its age", async () => {
    mount([runtime("claude", { status: "offline" })], { claude: report([40], { observed_at: ago(180) }) });
    const popup = await open();
    expect(popup).toHaveTextContent("Offline");
    expect(popup).toHaveTextContent("60%");
    expect(popup).toHaveTextContent(/Back (at \d\d:\d\d|on \w+ \d\d:\d\d), read 3h ago/);
  });

  it("counts a provider once across two machines, with the most recent reading", async () => {
    mount(
      [runtime("old", { provider: "claude" }), runtime("new", { provider: "claude", daemon_id: "beta" })],
      { old: report([90], { observed_at: ago(60) }), new: report([25]) },
    );
    expect(rings()).toHaveLength(1);
    expect(screen.getByRole("button")).toHaveAccessibleName("Plans: Claude 75% left");
    expect(await open()).toHaveTextContent("On 2 machines");
  });

  it("lists agents, credits and the backup model that would take over", async () => {
    const credits = { has_credits: true, unlimited: false, balance: "12.5000" };
    const config = { fallbacks: [{ provider: "codex", model: "backup-1" }] };
    mount(
      [runtime("claude", { metadata: { capabilities: ["model-fallback-v1"] } })],
      { claude: report([75], { credits }) },
      {
        agents: [
          { id: "a", name: "Ada", created_at: "2026-01-01", runtime_id: "claude", runtime_config: config },
          { id: "b", name: "Bo", created_at: "2026-01-02", runtime_id: "claude", runtime_config: {} },
          { id: "c", name: "Gone", created_at: "2026-01-03", runtime_id: "claude", runtime_config: config, archived_at: ago(1) },
        ],
      },
    );
    const popup = await open();
    expect(popup).toHaveTextContent("Ada, Bo");
    expect(popup).toHaveTextContent("Ada moves to backup-1 if Claude runs out.");
    expect(popup).toHaveTextContent("12.5 left");
    expect(popup).not.toHaveTextContent("Gone");
  });

  it("lists the plans in one order, whatever is left of them, and says how long a session is", async () => {
    const claude = report([10]);
    claude.windows[0]!.window_minutes = 300;
    const given = { vibe: "Mistral", antigravity: "Agy" } as Record<string, string>;
    mount(["antigravity", "vibe", "codex", "claude"].map((id) => runtime(id, { custom_name: given[id] })), { claude }, {
      agents: [["a2", "codex", "2026-01-02"], ["a1", "claude", "2026-01-01"], ["a3", "vibe", "2026-01-03"]].map(([id, runtime_id, created_at]) => ({ id, name: id, runtime_id, created_at, archived_at: null })),
    });
    const popup = await open();
    // The agents' order first, then the plan nobody uses, each by the name its owner gave it.
    expect(within(popup).getAllByRole("region").map((plan) => plan.getAttribute("aria-label"))).toEqual(["Claude", "Codex", "Mistral", "Agy"]);
    expect(popup).toHaveTextContent("5 hours90%");
  });

  it("opens and closes from the keyboard and gives focus back", async () => {
    mount([runtime("claude")], { claude: report([40]) });
    await userEvent.tab();
    const button = screen.getByRole("button");
    expect(button).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByRole("dialog")).toHaveTextContent("No agent right now");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(button).toHaveFocus();
  });

  it("leads to the numbers from the foot of the popover", async () => {
    mount([runtime("claude")], { claude: report([10]) });
    const popup = await open();
    expect(within(popup).getByRole("link", { name: "Usage and costs" })).toHaveAttribute("href", "/acme/usage");
  });

  it("asks for nothing as a guest", () => {
    const { container } = mount([runtime("claude")], { claude: report([40]) }, { ui: <PlanRings wsId="ws" guest /> });
    expect(container).toBeEmptyDOMElement();
  });
});

describe("PlanChip", () => {
  it("shows the plan behind the answering runtime and opens only that one", async () => {
    mount([runtime("claude"), runtime("codex")], { claude: report([80]), codex: report([10]) }, {
      ui: <PlanChip wsId="ws" runtimeId="claude" />,
    });
    const chip = screen.getByRole("button", { name: "Claude 20% left" });
    await userEvent.click(chip);
    const popup = await screen.findByRole("dialog");
    expect(within(popup).getAllByRole("region")).toHaveLength(1);
  });

  it("stays silent for a runtime it does not know", () => {
    const { container } = mount([runtime("claude")], {}, { ui: <PlanChip wsId="ws" runtimeId="gone" /> });
    expect(container).toBeEmptyDOMElement();
  });
});
