import { describe, expect, it } from "vitest";
import { afterBeside, canBeside, isBoard, modeOfUrl, modeRoot, placeOf, sideKey } from "./model";

describe("modeOfUrl", () => {
  it.each([
    ["/acme/inbox", "pilot"],
    ["/acme/inbox?view=inbox", null],
    ["/acme/factory", "tasks"],
    ["/acme/workflows", "tasks"],
    ["/acme/issues", "tasks"],
    ["/acme/issues/AC-1", "tasks"],
    ["/acme/projects/p1", "tasks"],
    ["/acme/chat?session=s1", "talk"],
    ["/acme/diffs", null],
    ["/acme/review", "pilot"],
    ["/acme/review/AC-1", "pilot"],
    ["/acme/projects", null],
    ["/acme/settings", null],
    ["/acme/terminal/t1", null],
  ])("%s is %s", (url, mode) => {
    expect(modeOfUrl(url)).toBe(mode);
  });
});

describe("the side list", () => {
  it("tells a board from one of its tasks", () => {
    expect(isBoard("/acme/issues")).toBe(true);
    expect(isBoard("/acme/projects/p1")).toBe(true);
    expect(isBoard("/acme/issues/AC-1")).toBe(false);
    expect(sideKey("/acme/issues")).toBe("board");
    expect(sideKey("/acme/issues/AC-1")).toBe("tasks");
    expect(sideKey("/acme/settings")).toBe("page");
  });
});

describe("modeRoot", () => {
  it("starts each mode on its own page of the workspace", () => {
    expect(modeRoot("pilot", "acme")).toBe("/acme/inbox");
    expect(modeRoot("tasks", "acme")).toBe("/acme/factory");
    expect(modeRoot("talk", "acme")).toBe("/acme/chat");
    expect(modeRoot("review", "acme")).toBe("/acme/review");
  });
});

describe("placeOf", () => {
  it("follows the issue of the page, by its id", () => {
    expect(placeOf("/acme/issues/AC-1", "p1", "uuid-1")).toEqual({ kind: "issue", id: "uuid-1", projectId: "p1" });
    expect(placeOf("/acme/review/AC-1", null, null)).toEqual({ kind: "issue", id: null, projectId: null });
  });

  it("follows a conversation, a terminal, a page and a file", () => {
    expect(placeOf("/acme/chat?session=s1", null, null)).toMatchObject({ kind: "chat", id: "s1" });
    expect(placeOf("/acme/terminal/t1", null, null)).toMatchObject({ kind: "terminal", id: "t1" });
    expect(placeOf("/acme/browser/b1?url=x", null, null)).toMatchObject({ kind: "browser", id: "b1" });
    expect(placeOf("/acme/file?root=/srv/app&path=README.md", null, null)).toMatchObject({
      kind: "file",
      id: "/srv/app/README.md",
    });
  });

  it("shows the overview of the project elsewhere", () => {
    expect(placeOf("/acme/projects/p2", "p1", null)).toEqual({ kind: "overview", id: null, projectId: "p2" });
    expect(placeOf("/acme/issues", "p1", null)).toEqual({ kind: "overview", id: null, projectId: "p1" });
  });
});

describe("beside", () => {
  it("takes tools, diffs and issue/review pages, and refuses the home page", () => {
    expect(canBeside("/acme/terminal/t1")).toBe(true);
    expect(canBeside("/acme/browser/b1")).toBe(true);
    expect(canBeside("/acme/file?path=a")).toBe(true);
    expect(canBeside("/acme/diffs")).toBe(true);
    expect(canBeside("/acme/issues/AC-1")).toBe(true);
    expect(canBeside("/acme/issues")).toBe(false);
    expect(canBeside("/acme/terminal")).toBe(false);
    expect(canBeside("/acme/chat?home=1")).toBe(false);
  });

  it("gives the center the tab looked at before, else the first other one", () => {
    const tabs = [{ id: "a" }, { id: "b" }, { id: "c" }] as never;
    expect(afterBeside({ tabs, recentTabIds: ["c", "b"] }, "c")).toBe("b");
    expect(afterBeside({ tabs, recentTabIds: [] }, "a")).toBe("b");
    expect(afterBeside({ tabs: [{ id: "a" }] as never, recentTabIds: ["a"] }, "a")).toBeNull();
  });
});

describe("the home", () => {
  it("is the Chat page with nothing sent, until the address names a session", () => {
    expect(modeRoot("home", "acme")).toBe("/acme/chat?home=1");
    expect(modeOfUrl("/acme/chat?home=1")).toBe("home");
    expect(sideKey("/acme/chat?home=1&agent=a1")).toBe("home");
    expect(modeOfUrl("/acme/chat?home=1&session=s1")).toBe("talk");
    expect(modeOfUrl("/acme/chat")).toBe("talk");
    expect(placeOf("/acme/chat?home=1", "p1", null)).toEqual({ kind: "overview", id: null, projectId: "p1" });
  });
});
