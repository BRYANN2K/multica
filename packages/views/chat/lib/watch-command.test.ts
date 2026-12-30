// @vitest-environment node
import { describe, expect, it } from "vitest";
import { watchArgument, watchCandidates } from "./watch-command";

const app = { repo_owner: "acme", repo_name: "app", number: 4 };
const site = { repo_owner: "acme", repo_name: "site", number: 9 };

describe("watch command", () => {
  it("reads only the command itself", () => {
    expect(watchArgument("/watch")).toBe("");
    expect(watchArgument("  /watch #12 ")).toBe("#12");
    expect(watchArgument("/watcher")).toBeNull();
    expect(watchArgument("please /watch")).toBeNull();
  });

  it("offers the chat's pull requests, or the one an address names", () => {
    expect(watchCandidates("", [app, site], [])).toEqual([app, site]);
    expect(watchCandidates("https://github.com/acme/other/pull/2", [app], [])).toEqual([
      { repo_owner: "acme", repo_name: "other", number: 2 },
    ]);
    expect(watchCandidates("site", [app, site], [])).toEqual([site]);
  });

  it("places a number in the chat's repositories, else the workspace's", () => {
    expect(watchCandidates("#9", [app, site], [])).toEqual([site]);
    expect(watchCandidates("12", [app], [])).toEqual([{ ...app, number: 12 }]);
    expect(watchCandidates("12", [], ["git@github.com:acme/app.git", "not a repo"])).toEqual([{ ...app, number: 12 }]);
    expect(watchCandidates("12", [], [])).toEqual([]);
  });
});
