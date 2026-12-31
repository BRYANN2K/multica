// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { PanelPlace } from "@multica/core/panel";
import type { Agent, ChatSession, Issue, Project, Squad } from "@multica/core/types";
import { pickMainAgent, type MainAgentSources } from "./main-agent";

const agents = ["first", "lead", "assigned", "chatting", "head", "chosen", "recent"].map((id) => ({ id })) as Agent[];
const squad = (leader_id: string, member_count: number, archived_at: string | null = null) =>
  ({ leader_id, member_count, archived_at }) as Squad;
const chat = (id: string, agent_id: string, updated_at: string, pinned = false, more: Partial<ChatSession> = {}) =>
  ({ id, agent_id, updated_at, pinned, status: "active", project_id: null, ...more }) as ChatSession;
const projects = [{ id: "shop", lead_agent_id: "lead" }] as Project[];
const issue = { project_id: "shop", assignee_type: "agent", assignee_id: "assigned" } as Issue;
const place = (kind: PanelPlace["kind"], id: string | null = null, projectId: string | null = null): PanelPlace => ({
  kind,
  id,
  projectId,
});
const all: MainAgentSources = {
  projects,
  squads: [squad("first", 1), squad("head", 4), squad("first", 9, "2026-01-01")],
  sessions: [chat("s1", "chatting", "2026-01-01"), chat("s2", "recent", "2026-02-01")],
  chosen: "chosen",
};
const pick = (sources: MainAgentSources, at?: PanelPlace | null) => pickMainAgent(agents, sources, at)?.id;

describe("pickMainAgent", () => {
  it("takes the lead of the place's project, from the place, the issue or the chat", () => {
    expect(pick(all, place("overview", null, "shop"))).toBe("lead");
    expect(pick({ ...all, issue }, place("issue", "i1"))).toBe("lead");
    const sessions = [chat("s1", "chatting", "2026-01-01", false, { project_id: "shop" })];
    expect(pick({ ...all, sessions }, place("chat", "s1"))).toBe("lead");
  });

  it("else the agent of the place: who the issue is assigned to, whom the chat is with", () => {
    expect(pick({ ...all, projects: [], issue }, place("issue", "i1"))).toBe("assigned");
    expect(pick(all, place("chat", "s1"))).toBe("chatting");
    expect(pick({ ...all, projects: [], issue: { ...issue, assignee_type: "member" } }, place("issue", "i1"))).toBe("chosen");
  });

  it("else the default agent the person chose, then the leader of the largest squad", () => {
    expect(pick(all)).toBe("chosen");
    expect(pick({ ...all, chosen: null })).toBe("head");
  });

  it("else the chat that moved last, pinned ones first, then the first agent", () => {
    const sessions = [...all.sessions!, chat("s3", "lead", "2026-03-01", false, { status: "archived" })];
    expect(pick({ sessions })).toBe("recent");
    expect(pick({ sessions: [...sessions, chat("s4", "chatting", "2025-01-01", true)] })).toBe("chatting");
    expect(pick({})).toBe("first");
    expect(pickMainAgent([], all)).toBeNull();
  });

  it("passes over an agent the person may not talk to", () => {
    expect(pick({ ...all, chosen: "gone", squads: [squad("gone", 9)] })).toBe("recent");
  });
});
