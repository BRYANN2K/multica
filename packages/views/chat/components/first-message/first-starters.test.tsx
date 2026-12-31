// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatSessionsOptions } from "@multica/core/chat/queries";
import { I18nProvider } from "@multica/core/i18n/react";
import type { PlanCard } from "@multica/core/projects/plan";
import type { Agent, ChatSession } from "@multica/core/types";
import enChat from "../../../locales/en/chat.json";
import enFirst from "../../../locales/en/first.json";
import { WindowHostProvider, type WindowHost } from "../../../window/window-host";
import { FirstStarters } from "./first-starters";

const plan = vi.hoisted(() => ({ cards: [] as PlanCard[], loading: false }));
const push = vi.hoisted(() => vi.fn());

vi.mock("../../../projects/components/plan/use-plan", () => ({ usePlan: () => plan }));
vi.mock("../../../navigation", () => ({ useNavigation: () => ({ push }) }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => "ws-1" }));
vi.mock("@multica/core/paths", () => ({ useWorkspacePaths: () => ({ inbox: () => "/acme/inbox" }) }));

const agent = {
  id: "a-1",
  name: "Ada",
  conversation_starters: [
    { label: "Review a change", prompt: "Review it" },
    { label: "Write a spec", prompt: "Write it" },
  ],
} as unknown as Agent;

const card = (number: number, ask: PlanCard["ask"]) => ({ issue: { id: `i-${number}`, number }, ask }) as PlanCard;

const session = (id: string, title: string, at: string, more?: Partial<ChatSession>) =>
  ({
    id,
    title,
    status: "active",
    updated_at: at,
    last_message: { created_at: at },
    ...more,
  }) as unknown as ChatSession;

const open = vi.fn();
const host = { open } as unknown as WindowHost;
const onPick = vi.fn();
let qc: QueryClient;

const tree = (given: WindowHost | null, leavingTop: number | null = null) => (
  <QueryClientProvider client={qc}>
    <I18nProvider locale="en" resources={{ en: { chat: enChat, first: enFirst } }}>
      <WindowHostProvider host={given}>
        <FirstStarters agent={agent} onPick={onPick} hidden={false} docked={false} leavingTop={leavingTop} />
      </WindowHostProvider>
    </I18nProvider>
  </QueryClientProvider>
);

const labels = () => screen.getAllByRole("button").map((button) => button.textContent);
const sessions = (list: ChatSession[]) => qc.setQueryData(chatSessionsOptions("ws-1").queryKey, list);

beforeEach(() => {
  plan.cards = [];
  plan.loading = false;
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  sessions([]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("chips of the window", () => {
  it("are absent outside the full window", () => {
    plan.cards = [card(1, "review")];
    sessions([session("s-1", "Chat settings", "2026-01-02T00:00:00Z")]);
    render(tree(null));
    expect(labels()).toEqual(["Review a change", "Write a spec"]);
  });

  it("say nothing when nothing waits and nothing was said", () => {
    plan.cards = [card(1, null)];
    render(tree(host));
    expect(labels()).toEqual(["Review a change", "Write a spec"]);
  });

  it("count the decisions of Pilot and lead there, ahead of the starters", () => {
    plan.cards = [card(1, "review"), card(2, "decide"), card(3, null)];
    render(tree(host));
    expect(labels()).toEqual(["2 decisions wait for you", "Review a change", "Write a spec"]);
    const chip = screen.getByRole("button", { name: "2 decisions wait for you" });
    expect(chip.querySelector(".bg-warning")).not.toBeNull();
    expect(document.querySelectorAll(".bg-warning")).toHaveLength(1);
    fireEvent.click(chip);
    expect(push).toHaveBeenCalledWith("/acme/inbox");
  });

  it("say one decision in the singular, and nothing while the cards load", () => {
    plan.cards = [card(1, "answer")];
    const view = render(tree(host));
    expect(screen.getByRole("button", { name: "1 decision waits for you" })).toBeInTheDocument();
    plan.loading = true;
    view.rerender(tree(host));
    expect(screen.queryByText("1 decision waits for you")).not.toBeInTheDocument();
  });

  it("open the last discussion by its title", () => {
    sessions([
      session("s-1", "Chat settings", "2026-01-02T00:00:00Z"),
      session("s-2", "Offline basket", "2026-01-03T00:00:00Z"),
      session("s-3", "Put away", "2026-01-05T00:00:00Z", { status: "archived" }),
      session("s-4", "", "2026-01-06T00:00:00Z"),
      session("s-5", "Never written in", "2026-01-07T00:00:00Z", { last_message: null }),
    ]);
    render(tree(host));
    expect(labels()).toEqual(["Resume: Offline basket", "Review a change", "Write a spec"]);
    fireEvent.click(screen.getByRole("button", { name: "Resume: Offline basket" }));
    expect(open).toHaveBeenCalledWith({ kind: "chat", id: "s-2" });
  });

  it("keep their words while they fade", async () => {
    sessions([session("s-1", "Chat settings", "2026-01-02T00:00:00Z")]);
    const view = render(tree(host));
    view.rerender(tree(host, 400));
    await act(async () => {
      sessions([session("s-2", "Just sent", "2026-01-09T00:00:00Z")]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByText("Resume: Chat settings")).toBeInTheDocument();
    view.rerender(tree(host));
    expect(screen.getByText("Resume: Just sent")).toBeInTheDocument();
  });

  it("do not change what picking a starter does", () => {
    plan.cards = [card(1, "review")];
    render(tree(host));
    fireEvent.click(screen.getByRole("button", { name: "Write a spec" }));
    expect(onPick).toHaveBeenCalledWith("Write it");
  });

  it("take the starters out of a third line, never a chip of the window", () => {
    // jsdom lays nothing out: one chip a line.
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
      return [...(this.parentElement?.children ?? [])].indexOf(this) * 40;
    });
    plan.cards = [card(1, "review")];
    sessions([session("s-1", "Chat settings", "2026-01-02T00:00:00Z")]);
    render(tree(host));
    expect(labels()).toEqual(["1 decision waits for you", "Resume: Chat settings"]);
  });
});
