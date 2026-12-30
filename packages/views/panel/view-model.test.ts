// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { PanelPlace, PanelView } from "@multica/core/panel";
import { tasksNamed } from "./blocks/tasks";
import { timeByStep } from "./blocks/time";
import { linkedIssues } from "./blocks/linked";
import { addBlock, answerTo, blocksOf, freeTitle, moveBlock, newsOf, panelTabs, parseRecipe, pickMainAgent, recipeOf, selectedTab, togglePin } from "./view-model";
import { DEFAULT_BLOCKS } from "./view-defaults";

const view = (patch: Partial<PanelView>): PanelView => ({
  id: "v1",
  workspace_id: "ws",
  owner_id: "me",
  title: "Release",
  slot: null,
  place_kind: "overview",
  place_id: null,
  kind: "blocks",
  blocks: [],
  html: null,
  created_by_type: "agent",
  created_by_id: "a1",
  changed_by_type: "agent",
  changed_by_id: "a1",
  revision: 1,
  can_undo: false,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  ...patch,
});
const issue: PanelPlace = { kind: "issue", id: "i1", projectId: null };
const overview: PanelPlace = { kind: "overview", id: null, projectId: null };
const block = (id: string) => ({ id, type: id, size: "full" as const });

describe("tabs", () => {
  it("shows the place, the whole, then the views that belong there", () => {
    const views = [view({ id: "everywhere" }), view({ id: "here", place_kind: "issue", place_id: "i1" }), view({ id: "elsewhere", place_kind: "issue", place_id: "i2" })];
    expect(panelTabs(views, issue).map((t) => t.key)).toEqual(["place", "overview", "everywhere", "here"]);
    expect(panelTabs(views, overview).map((t) => t.key)).toEqual(["overview", "everywhere"]);
  });

  it("uses the person's arrangement, the one written for this place first", () => {
    const views = [
      view({ id: "all", slot: "issue", place_kind: "issue", blocks: [block("files")] }),
      view({ id: "one", slot: "issue", place_kind: "issue", place_id: "i1", blocks: [block("runs")] }),
    ];
    expect(panelTabs(views, issue)[0]!.view?.id).toBe("one");
    expect(panelTabs(views, { ...issue, id: "i2" })[0]!.view?.id).toBe("all");
    expect(blocksOf(panelTabs([], issue)[0]!)).toBe(DEFAULT_BLOCKS.issue);
  });

  it("keeps the choice when a place does not offer it", () => {
    expect(selectedTab("overview", panelTabs([], issue)).key).toBe("overview");
    expect(selectedTab("place", panelTabs([], overview)).key).toBe("overview");
  });
});

describe("blocks", () => {
  it("moves, pins and adds without touching the others", () => {
    const blocks = [block("a"), block("b")];
    expect(moveBlock(blocks, "b", 0).map((b) => b.id)).toEqual(["b", "a"]);
    expect(togglePin(togglePin(blocks, "a"), "a")[0]!.config).toEqual({});
    expect(addBlock([block("runs")], "runs", "half")[1]!.id).toBe("runs-2");
  });
});

describe("recipe", () => {
  it("reads back what it writes", () => {
    const v = view({ blocks: [block("files")] });
    expect(parseRecipe(recipeOf(v), "blocks")).toEqual({ recipe: { title: "Release", blocks: v.blocks } });
  });

  it("says what is wrong", () => {
    expect(parseRecipe("{", "blocks")).toMatchObject({ error: { key: "syntax" } });
    expect(parseRecipe('{"title":"x","blocks":[{"type":"note","size":"big"}]}', "blocks")).toEqual({ error: { key: "block_size", at: 1 } });
    expect(parseRecipe('{"title":"x"}', "page")).toEqual({ error: { key: "html" } });
  });
});

describe("server limits", () => {
  it("gives a new view a title that no view of its own has", () => {
    expect(freeTitle("New view", [view({ title: "New view" }), view({ title: "New view 2" })])).toBe("New view 3");
    expect(freeTitle("New view", [view({ title: "New view", slot: "overview" })])).toBe("New view");
  });

  it("refuses a recipe the server would refuse", () => {
    const many = Array.from({ length: 25 }, () => ({ type: "note" }));
    expect(parseRecipe(JSON.stringify({ title: "x", blocks: many }), "blocks")).toEqual({ error: { key: "over_limit" } });
    expect(parseRecipe(JSON.stringify({ title: "x".repeat(81), blocks: [] }), "blocks")).toEqual({ error: { key: "title_long" } });
    const big = { title: "x", blocks: [{ type: "note", config: { text: "é".repeat(2100) } }] };
    expect(parseRecipe(JSON.stringify(big), "blocks")).toEqual({ error: { key: "block_config_big", at: 1 } });
  });
});

describe("news", () => {
  it("names the agent who made a change not seen yet, never the person", () => {
    expect(newsOf(view({ revision: 2, changed_by_id: "a2" }), 1)).toBe("a2");
    expect(newsOf(view({ revision: 2 }), 2)).toBeNull();
    expect(newsOf(view({ revision: 2, changed_by_type: "member" }), 1)).toBeNull();
  });

  it("takes as the answer a view an agent made or changed since the request", () => {
    expect(answerTo([view({ revision: 1 })], { v1: 1 })).toBeNull();
    expect(answerTo([view({ revision: 2 })], { v1: 1 })?.id).toBe("v1");
    expect(answerTo([view({ revision: 2, changed_by_type: "member" })], { v1: 1 })).toBeNull();
  });
});

describe("block data", () => {
  it("adds up every visit of a step, the running one included", () => {
    const rows = timeByStep([
      { status: "todo", duration: 60 },
      { status: "review", duration: 10 },
      { status: "todo", duration: null },
    ] as never);
    expect(rows[0]).toEqual({ status: "todo", ms: 60 });
  });

  it("reads linked issues from the metadata, and skips the removed ones", () => {
    const rows = linkedIssues({ "linear.acme-1": "https://linear.app/acme/issue/ENG-4/x", "github.gone": false });
    expect(rows.map((r) => r.provider)).toEqual(["linear"]);
  });

  it("lists the tasks a chat names, the latest first and once each", () => {
    const a = "11111111-1111-1111-1111-111111111111";
    const b = "22222222-2222-2222-2222-222222222222";
    const say = (id: string) => ({ content: `[X](mention://issue/${id})` });
    expect(tasksNamed([say(a), say(b), say(a)])).toEqual([a, b]);
  });
});

describe("the main agent", () => {
  const agents = ["lead", "assigned", "quick", "latest"].map((id) => ({ id, archived_at: null }) as never);
  const projects = [{ id: "p1", lead_agent_id: "lead" } as never];
  const sessions = [{ id: "s1", agent_id: "latest", project_id: "p1", updated_at: "2026-01-02" } as never];
  const issue = { project_id: "p1", assignee_type: "agent", assignee_id: "assigned" } as never;
  const onIssue: PanelPlace = { kind: "issue", id: "i1", projectId: null };
  const elsewhere: PanelPlace = { kind: "overview", id: null, projectId: null };

  it("is the lead of the place's project, then the agent of the place, the quick chat one, the latest", () => {
    const known = { agents, projects, sessions, issue, chosen: "quick" };
    expect(pickMainAgent(onIssue, known)?.id).toBe("lead");
    expect(pickMainAgent({ kind: "chat", id: "s1", projectId: null }, { ...known, issue: undefined })?.id).toBe("lead");
    expect(pickMainAgent(onIssue, { ...known, projects: [] })?.id).toBe("assigned");
    expect(pickMainAgent(elsewhere, { ...known, issue: undefined })?.id).toBe("quick");
    expect(pickMainAgent(elsewhere, { ...known, issue: undefined, chosen: null })?.id).toBe("latest");
  });
});

