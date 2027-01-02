// @vitest-environment node
import { describe, expect, it } from "vitest";
import { paths } from "@multica/core/paths";
import { asksFactory, asksTaskPage, mapHref, studioHref, taskHref, taskPageHref } from "./addresses";

const workspace = paths.workspace("acme");
const params = (href: string) => new URL(href, "http://example.com").searchParams;

describe("the addresses of a studio", () => {
  it("names the studio, its map and the task to come back to", () => {
    const studio = studioHref(workspace, "p 1", "wf/2");
    expect(params(studio).get("factory")).toBe("wf/2");
    expect(asksFactory(params(studio))).toBe(false);
    const map = params(mapHref(workspace, "p1", "wf2", "ABC-1"));
    expect([map.get("factory"), map.get("hand"), asksFactory(map)]).toEqual(["wf2", "ABC-1", true]);
    expect(params(mapHref(workspace, "p1", "wf2")).has("hand")).toBe(false);
  });

  it("leaves the factory what was the factory's", () => {
    for (const param of ["edit=1", "new=1", "measures=1", "step=x", "task=t", "view=v", "layout=board"]) {
      expect(asksFactory(new URLSearchParams(`factory=wf&${param}`))).toBe(true);
    }
  });

  it("keeps a way to the task's own page", () => {
    expect(asksTaskPage(params(taskPageHref(workspace, "ABC-1")))).toBe(true);
    expect(asksTaskPage(params(taskHref(workspace, "ABC-1")))).toBe(false);
  });
});
