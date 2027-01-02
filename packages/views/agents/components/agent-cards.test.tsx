import { screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { runtimeListOptions } from "@multica/core/runtimes";
import type { Agent } from "@multica/core/types";
import { agentListOptions } from "@multica/core/workspace/queries";
import { mountInWorkspace } from "../../test/studio-mount";
import { AgentCards } from "./agent-cards";

vi.mock("@multica/core/hooks", async (original) => ({ ...(await original<object>()), useWorkspaceId: () => "ws" }));
vi.mock("@multica/core/permissions", () => ({ useIsGuest: () => false }));
vi.mock("../../common/actor-avatar", () => ({ ActorAvatar: () => null }));

const agent = (n: number, over: Partial<Agent> = {}) =>
  ({
    id: `a${n}`, workspace_id: "ws", name: `Agent ${n}`, description: `Role ${n}`, runtime_id: "r1", model: "claude-opus-5-6",
    runtime_config: {}, archived_at: null, created_at: `2026-01-0${n}T00:00:00Z`, ...over,
  }) as unknown as Agent;
const backup = { fallbacks: [{ provider: "codex", model: "gpt-5.6", thinking_level: "" }] };

const mount = (agents: Agent[]) =>
  mountInWorkspace(<AgentCards otherwise={<p>table</p>} />, (qc) => {
    qc.setQueryData(agentListOptions("ws").queryKey, agents as never);
    qc.setQueryData(runtimeListOptions("ws").queryKey, [{ id: "r1", provider: "claude" }] as never);
  });

it("lists who works, as what and with which model, in the order they came", () => {
  mount([
    agent(2, { model: "", runtime_config: backup }),
    agent(1, { runtime_config: { ...backup, fallback_on: { quota: false } } }),
    agent(3, { runtime_id: "" }),
    agent(4, { archived_at: "2026-02-01T00:00:00Z" }),
  ]);
  const cards = screen.getAllByRole("link", { name: /Agent \d/ });
  expect(cards.map((card) => card.textContent)).toEqual(["Agent 1Role 1Opus 5.6", "Agent 2Role 2Claude", expect.stringMatching(/^Agent 3Role 3/)]);
  expect(cards[0]).toHaveAttribute("href", "/acme/agents/a1");
  // One has no backup, and one was told not to use its own when its plan is empty.
  expect(within(screen.getByRole("region", { name: "When a plan runs out" })).getByText("1 of 3 agents")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "New agent" })).toHaveAttribute("href", "/acme/agents/new");
  expect(screen.getByRole("button", { name: "Show as a table" })).toHaveAttribute("href", "/acme/agents?view=table");
});

it("leaves an empty workspace to the page that says what to do", () => {
  mount([]);
  expect(screen.getByText("table")).toBeInTheDocument();
});
