// @vitest-environment node
import { describe, expect, it } from "vitest";
import { resolveSettingsLocation } from "../settings-navigation";
import { BLOCKS, blocksAt, placeOf, SECTION_IDS, visibleBlocks, type SectionId, type SettingsState } from "./sections";

const OWNER: SettingsState = {
  role: "owner",
  classic: false,
  fullWindowOff: false,
  canToggleLayout: true,
  hostPages: new Set(["tickets", "plan", "chat-runs", "chat-pulls", "browser", "terminals", "running-apps"]),
  devicePages: new Set(["daemon", "storage", "updates"]),
  voice: true,
  security: true,
  billing: false,
  plugins: false,
  channels: false,
  apps: false,
  guests: true,
};
const as = (state: Partial<SettingsState>): SettingsState => ({ ...OWNER, ...state });

const place = (address: string, state: SettingsState = OWNER) => {
  const params = new URLSearchParams(address);
  const location = resolveSettingsLocation(params);
  const tab = params.get("tab") === "issue-statuses" ? "issue-statuses" : location.tab;
  return placeOf(tab, location.section, state);
};

const sectionsOf = (state: SettingsState) =>
  SECTION_IDS.filter((id) => visibleBlocks(state).some((block) => block.section === id));

/** Every page of before, and where it is now. */
const PAGES: readonly [string, SectionId, string | null][] = [
  ["profile", "you", "account"],
  ["preferences", "you", "region"],
  ["appearance", "appearance", null],
  ["notifications", "notifications", null],
  ["shortcuts", "shortcuts", null],
  ["access", "advanced", "developer-access"],
  ["workspace", "workspace", null],
  ["members", "workspace", "members"],
  ["usage", "agents", "machine-doors"],
  ["security", "advanced", "security"],
  ["workflows", "tasks", "factory"],
  ["taxonomy", "tasks", "taxonomy"],
  ["quick-actions", "tasks", "quick-actions"],
  ["runtimes", "agents", "machine-doors"],
  ["skills", "agents", "machine-doors"],
  ["code", "connections", "code"],
  ["tickets", "connections", "tickets"],
  // None is set up on this server: the section opens, without the block.
  ["channels", "connections", null],
  ["mcp", "connections", "mcp"],
  ["daemon", "agents", "daemon"],
  ["voice-input", "tools", "voice"],
  ["plan", "advanced", "thresholds"],
  ["chat-runs", "advanced", "chat-runs"],
  ["chat-pulls", "advanced", "pull-requests"],
  ["browser", "tools", "browser"],
  ["terminals", "tools", "terminals"],
  ["running-apps", "tools", "running-apps"],
  ["storage", "advanced", "storage"],
  ["updates", "advanced", "updates"],
];

describe("ten sections", () => {
  it("has a place for each of the 29 pages of before", () => {
    expect(PAGES).toHaveLength(29);
    for (const [tab, section, block] of PAGES) {
      expect({ tab, ...place(`tab=${tab}`) }).toEqual({ tab, section, block });
    }
  });

  it("is ten sections, each with something in it for an owner", () => {
    expect(SECTION_IDS).toHaveLength(10);
    expect(sectionsOf(OWNER)).toEqual([...SECTION_IDS]);
  });

  it("gives billing, plugins, messaging and apps their place when they can work", () => {
    const state = as({ billing: true, plugins: true, channels: true, apps: true });
    expect(place("tab=billing", state)).toEqual({ section: "workspace", block: "billing" });
    expect(place("tab=plugins", state)).toEqual({ section: "connections", block: "plugins" });
    expect(place("tab=channels", state)).toEqual({ section: "connections", block: "channels" });
    expect(place("tab=apps", state)).toEqual({ section: "connections", block: "apps-door" });
    expect(visibleBlocks(OWNER).map((block) => block.id)).not.toEqual(
      expect.arrayContaining(["billing", "plugins", "channels", "apps-door"]),
    );
  });

  it.each([
    ["tab=tokens", "advanced", "developer-access"],
    ["tab=multica-mcp", "advanced", "developer-access"],
    ["tab=labels", "tasks", "taxonomy"],
    ["tab=properties", "tasks", "taxonomy"],
    ["tab=issue-statuses", "tasks", "step-library"],
    ["tab=issue", "tasks", "new-task"],
    ["tab=chat", "you", "chat"],
    ["tab=github", "connections", "code"],
    ["tab=repositories", "connections", "code"],
    ["tab=labs", "workspace", null],
    ["tab=preferences&section=appearance", "appearance", null],
    ["tab=preferences&section=new-tab", "tasks", "new-task"],
    ["tab=preferences&section=comments", "tasks", "reading"],
    ["tab=preferences&section=timezone", "you", "region"],
    ["tab=preferences&section=layout", "advanced", "classic"],
    ["tab=appearance&section=full-window", "advanced", "classic"],
    ["tab=workspace&section=delete", "advanced", "danger"],
    ["tab=workspace&section=name", "workspace", "general"],
    ["tab=members&section=guests", "workspace", "members"],
    ["tab=code&section=project-repositories", "connections", "project-repos"],
    ["tab=profile&section=delete-account", "you", "account"],
    ["tab=nothing-of-the-sort", "you", null],
  ])("leads the old address %s to its place", (address, section, block) => {
    expect(place(address)).toEqual({ section, block });
  });

  it("shows a member only what they can change", () => {
    const ids = visibleBlocks(as({ role: "member" })).map((block) => block.id);
    for (const id of ["general", "members", "code", "mcp", "security", "step-library"]) expect(ids).not.toContain(id);
    for (const id of ["account", "people-doors", "factory", "taxonomy", "tickets", "danger"]) expect(ids).toContain(id);
  });

  it("leaves a guest no section with nothing in it", () => {
    const state = as({ role: "guest" });
    expect(sectionsOf(state)).not.toContain("workspace");
    expect(sectionsOf(state)).not.toContain("connections");
    // A guest sees no agent, so has none to choose or to chat with.
    const ids = visibleBlocks(state).map((block) => block.id);
    expect(ids).not.toContain("default-agent");
    expect(ids).not.toContain("chat");
    // An address to it lands somewhere that exists.
    expect(sectionsOf(state)).toContain(place("tab=workspace", state).section);
    expect(sectionsOf(state)).toContain(place("tab=members", state).section);
  });

  it("offers the way to the classic layout once, in Advanced", () => {
    expect(BLOCKS.filter((block) => block.id === "classic")).toHaveLength(1);
    expect(visibleBlocks(as({ canToggleLayout: false, classic: true })).map((block) => block.id)).not.toContain(
      "classic",
    );
    expect(visibleBlocks(as({ canToggleLayout: false })).map((block) => block.id)).toContain("classic");
  });

  it("moves what the Studio list does not hold itself to sections it does", () => {
    const state = as({ studio: true });
    expect(sectionsOf(state)).not.toContain("agents");
    const ids = visibleBlocks(state).map((block) => block.id);
    // The list has the machines and the skills: no door to them.
    expect(ids).not.toContain("machine-doors");
    expect(place("tab=daemon", state)).toEqual({ section: "tools", block: "daemon" });
    expect(place("tab=preferences&section=default-agent", state)).toEqual({ section: "you", block: "default-agent" });
    // Labels and quick actions are each behind a line; what a person prefers is under their name.
    const drawn = (address: string) => blocksAt(place(address, state), state).map((block) => block.id);
    expect(drawn("tab=tasks")).toEqual(["factory"]);
    expect(drawn("tab=taxonomy")).toEqual(["taxonomy", "step-library"]);
    expect(drawn("tab=quick-actions")).toEqual(["quick-actions"]);
    expect(drawn("tab=you")).toEqual(expect.arrayContaining(["new-task", "reading"]));
    expect(blocksAt(place("tab=taxonomy"), OWNER).map((block) => block.id)).toContain("factory");
    // The other frame is as it was.
    expect(place("tab=daemon")).toEqual({ section: "agents", block: "daemon" });
  });

  it("keeps a page it does not know, under Tools", () => {
    const state = as({ hostPages: new Set([...OWNER.hostPages, "something-new"]) });
    expect(place("tab=something-new", state)).toEqual({ section: "tools", block: "extra-something-new" });
  });
});
