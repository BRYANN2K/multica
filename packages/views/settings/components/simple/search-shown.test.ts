// @vitest-environment node
import { describe, expect, it } from "vitest";
import { visibleBlocks, type SettingsState } from "./sections";
import { entryShown } from "./use-simple-search";

const OWNER: SettingsState = {
  role: "owner",
  classic: false,
  fullWindowOff: false,
  canToggleLayout: true,
  hostPages: new Set(["tickets", "plan"]),
  devicePages: new Set(["daemon"]),
  voice: false,
  security: false,
  billing: false,
  plugins: false,
  channels: false,
  apps: false,
  guests: false,
};

const shown = (tab: string, anchor?: string, state: SettingsState = OWNER) =>
  entryShown({ tab, anchor, title: "" }, new Set(visibleBlocks(state).map((block) => block.id)), state);

describe("search in ten sections", () => {
  it("leaves out the floating chat window and new tabs without the classic layout", () => {
    expect(shown("preferences", "chat")).toBe(false);
    expect(shown("preferences", "new-tab")).toBe(false);
    expect(shown("preferences", "chat", { ...OWNER, classic: true })).toBe(true);
    expect(shown("preferences", "new-tab", { ...OWNER, classic: true })).toBe(true);
    expect(shown("preferences", "new-tab", { ...OWNER, fullWindowOff: true })).toBe(true);
  });

  it("leaves out what cannot work and what the person cannot change", () => {
    expect(shown("channels", "slack")).toBe(false);
    expect(shown("voice-input", "voice-enabled")).toBe(false);
    expect(shown("workspace", "name", { ...OWNER, role: "member" })).toBe(false);
    expect(shown("workspace", "leave", { ...OWNER, role: "member" })).toBe(true);
    expect(shown("agents", "machines", { ...OWNER, role: "guest" })).toBe(false);
  });

  it("keeps the sections themselves and their doors", () => {
    expect(shown("tools")).toBe(true);
    expect(shown("workspace", "squads")).toBe(true);
    expect(shown("agents", "default-agent")).toBe(true);
    expect(shown("daemon", "row:Auto-start on launch")).toBe(true);
    expect(shown("workflows", "factory-steps")).toBe(true);
  });
});
