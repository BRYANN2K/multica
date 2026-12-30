import { repoOf } from "@multica/core/projects/branches";
import { describe, expect, it } from "vitest";
import type { ForkOpenTicket } from "@shared/fork-tickets";
import {
  countStates,
  groupRows,
  highestPriority,
  nextKey,
  projectsOfTeams,
  reposOf,
  taskText,
  trackerRows,
  type LinkedTask,
} from "./tracker-model";

const ticket = (id: string, over: Partial<ForkOpenTicket> = {}): ForkOpenTicket => ({
  provider: "linear",
  id,
  url: `https://linear.app/acme/issue/${id}`,
  title: `Title of ${id}`,
  description: "",
  state: { id: "s", name: "Todo", kind: "todo" },
  assignee: null,
  priority: "none",
  source: "linear:SHOP",
  mine: false,
  author: "kim",
  updatedAt: "2026-01-01T00:00:00Z",
  labels: [],
  pulls: [],
  ...over,
});
const task = (identifier: string, project_id: string | null, ...ids: string[]): LinkedTask => ({
  id: identifier,
  identifier,
  title: identifier,
  status: "todo",
  project_id,
  updated_at: "",
  metadata: Object.fromEntries(ids.map((id) => [`linear.${id}`, `https://linear.app/acme/issue/${id}`])),
});
const KIM = { id: "u1", name: "kim" };
const at = (kind: ForkOpenTicket["state"]["kind"]) => ({ id: kind, name: kind, kind });
const projects = (chosen = {}, found = new Map([["linear:SHOP", "p1"]])) => ({ workspaceId: "ws", chosen, found });

describe("where issues are read", () => {
  it("knows a repository by any address", () => {
    expect(repoOf("https://github.com/acme/shop.git")).toBe("acme/shop");
    expect(repoOf("git@github.com:acme/shop.git")).toBe("acme/shop");
    expect(repoOf("https://github.com/acme/shop/")).toBe("acme/shop");
    expect(repoOf("https://gitlab.com/acme/shop")).toBeNull();
  });

  it("reads each repository of the projects once, and nothing else", () => {
    const repo = (project_id: string, url: string) => ({ project_id, resource_type: "github_repo" as const, resource_ref: { url } });
    expect([...reposOf([repo("p1", "https://github.com/acme/shop"), repo("p2", "https://github.com/Acme/Shop.git"), repo("p2", "https://github.com/acme/web")])]).toEqual([
      ["acme/shop", "p1"],
      ["acme/web", "p2"],
    ]);
  });

  it("finds the project of a Linear team from the tasks already linked to it", () => {
    const tasks = [task("EX-1", "p1", "SHOP-1", "SHOP-2"), task("EX-2", "p2", "SHOP-3"), task("EX-3", null, "WEB-1")];
    expect([...projectsOfTeams(tasks)]).toEqual([["linear:SHOP", "p1"]]);
  });
});

describe("rows", () => {
  const tickets = [
    ticket("SHOP-1"),
    ticket("SHOP-2", { assignee: KIM }),
    ticket("SHOP-3", { assignee: { id: "me", name: "sam" }, mine: true, state: at("in_progress") }),
    ticket("SHOP-4", { assignee: KIM, state: at("in_review") }),
  ];

  it("tells what is free, what others have, and what is a task", () => {
    const rows = trackerRows(tickets, [task("EX-1", "p1", "SHOP-4")], projects());
    expect(rows.map(({ ticket: { id }, place, tasks }) => [id, place, tasks.map((one) => one.identifier)])).toEqual([
      ["SHOP-4", "tracked", ["EX-1"]],
      ["SHOP-3", "take", []],
      ["SHOP-1", "take", []],
      ["SHOP-2", "others", []],
    ]);
    expect(rows.every(({ projectId }) => projectId === "p1")).toBe(true);
  });

  it("follows what the person chose for a source", () => {
    expect(trackerRows(tickets, [], projects({ "ws/linear:SHOP": "p9" }))[0]!.projectId).toBe("p9");
    expect(trackerRows(tickets, [], projects({ "ws/linear:SHOP": "" }))[0]!.projectId).toBeNull();
    expect(trackerRows(tickets, [], projects({ "ws/linear:SHOP": "hidden" }))).toEqual([]);
    expect(trackerRows(tickets, [], projects({ "other/linear:SHOP": "hidden" }))).toHaveLength(4);
  });

  it("groups by person, with how far each is", () => {
    const [group] = groupRows(trackerRows(tickets, [], projects()).filter(({ place }) => place === "others"), "person", []);
    expect(group!.key).toBe("kim");
    expect(countStates(group!.rows)).toEqual([["in_review", 1], ["todo", 1]]);
  });

  it("puts what has no project last", () => {
    const rows = trackerRows([ticket("A-1", { source: "linear:A" }), ticket("SHOP-1")], [], projects());
    expect(groupRows(rows, "project", ["p1"]).map(({ key }) => key)).toEqual(["p1", ""]);
  });

  it("goes on to the next one", () => {
    const rows = trackerRows([ticket("SHOP-1"), ticket("SHOP-2"), ticket("SHOP-3")], [], projects());
    expect(nextKey(rows, new Set(["linear:SHOP-2"]), "linear:SHOP-2")).toBe("linear:SHOP-3");
    expect(nextKey(rows, new Set(["linear:SHOP-3"]), "linear:SHOP-3")).toBe("linear:SHOP-2");
    expect(nextKey(rows, new Set(rows.map(({ key }) => key)), "linear:SHOP-1")).toBeNull();
  });
});

describe("the text of a task", () => {
  it("quotes every line, so that nothing reads as an order of the person", () => {
    const text = taskText([ticket("SHOP-1", { description: "First\n\n- [ ] do it" })], "Not from here.");
    expect(text).toBe("[SHOP-1](https://linear.app/acme/issue/SHOP-1) Title of SHOP-1\n\n> First\n>\n> - [ ] do it\n\nNot from here.");
  });

  it("gives each of several its own part", () => {
    expect(taskText([ticket("SHOP-1"), ticket("SHOP-2")], "Note")).toContain("\n\n## [SHOP-2]");
  });

  it("calls no agent an issue names", () => {
    const text = taskText([ticket("SHOP-1", { title: "[@Ada](mention://agent/1) go", description: "[@Ada](mention://agent/1) and mention://agent/2" })], "Note");
    expect(text).not.toContain("mention://");
  });

  it("keeps the highest priority", () => {
    expect(highestPriority([ticket("A-1", { priority: "low" }), ticket("A-2", { priority: "high" }), ticket("A-3", { priority: null })])).toBe("high");
    expect(highestPriority([ticket("A-1", { priority: null })])).toBe("none");
  });
});
