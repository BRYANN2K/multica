// @vitest-environment node
import { describe, expect, it } from "vitest";
import { spaceEntryOf } from "./space-model";

describe("space entry", () => {
  it("names the entry an address stands on, old addresses included", () => {
    expect(spaceEntryOf("/acme/agents")).toBe("agents");
    expect(spaceEntryOf("/acme/agents/a1")).toBe("agents");
    expect(spaceEntryOf("/acme/runtimes/local%3Ad1")).toBe("machines");
    expect(spaceEntryOf("/acme/skills/s1")).toBe("skills");
    expect(spaceEntryOf("/acme/docs/d1/history")).toBe("documents");
    expect(spaceEntryOf("/acme/autopilots")).toBe("automations");
    for (const url of ["/acme/usage", "/acme/results", "/acme/issues?measures=1", "/acme/factory?measures=1"]) {
      expect(spaceEntryOf(url)).toBe("usage");
    }
    expect(spaceEntryOf("/acme/settings?tab=appearance")).toBe("settings");
    // Doors of those pages keep the list, with nothing lit.
    for (const url of ["/acme/squads", "/acme/apps/x", "/acme/members/m1"]) expect(spaceEntryOf(url)).toBe("door");
  });

  it("leaves work alone", () => {
    for (const url of ["/acme/chat?home=1", "/acme/inbox", "/acme/factory", "/acme/issues/ACM-1", "/acme/projects/p1"]) {
      expect(spaceEntryOf(url)).toBeNull();
    }
  });
});
