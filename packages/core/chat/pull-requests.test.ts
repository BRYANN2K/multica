import { describe, expect, it } from "vitest";
import type { ChatWakeup, GitHubPullRequest } from "../types";
import {
  DEFAULT_WATCH_SETTINGS,
  parseWatchSettings,
  placePullRequests,
  pullRequestKey,
  pullRequestsNamedIn,
  watchOf,
  watchOptions,
  type ChatPullRequest,
} from "./pull-requests";

const said = (id: string, content: string, over: object = {}) => ({ id, role: "assistant", content, message_kind: "message", ...over });
const pull = (number: number, repo = "shop"): ChatPullRequest => ({
  repo_owner: "acme",
  repo_name: repo,
  number,
  opened: false,
  head_sha: "",
  pull_request: { number } as GitHubPullRequest,
});
const at = (map: Map<string, ChatPullRequest[]>) => [...map].map(([id, pulls]) => [id, pulls.map(pullRequestKey)]);

describe("pullRequestsNamedIn", () => {
  it("keeps each once, the latest named last, and leaves wakeup turns out", () => {
    const refs = pullRequestsNamedIn([
      said("1", "https://github.com/acme/shop/pull/1 and https://github.com/acme/shop/pull/2"),
      said("2", "again https://github.com/Acme/Shop/pull/1/files"),
      said("3", "https://github.com/acme/shop/pull/9", { message_kind: "wakeup" }),
    ]);
    expect(refs.map(pullRequestKey)).toEqual(["acme/shop#2", "acme/shop#1"]);
  });
});

describe("placePullRequests", () => {
  it("shows each under the last answer that names it, by link or by number", () => {
    const messages = [said("1", "https://github.com/acme/shop/pull/1"), said("2", "see #1, it is green"), said("3", "#1", { role: "user" })];
    expect(at(placePullRequests(messages, [pull(1)]))).toEqual([["2", ["acme/shop#1"]]]);
  });

  it("does not guess between two repositories, nor inside a longer word", () => {
    expect(placePullRequests([said("1", "see #1 and a/b#7")], [pull(1), pull(1, "api"), pull(7)]).size).toBe(0);
  });

  it("waits for one that was not read yet", () => {
    expect(placePullRequests([said("1", "#1")], [{ ...pull(1), pull_request: null }]).size).toBe(0);
  });
});

describe("watch", () => {
  const wakeup = (over: object) =>
    ({ status: "active", condition: { type: "pull_request", event: "watch", repo: "Acme/Shop", number: 1, ...over } }) as unknown as ChatWakeup;

  it("finds the one that runs, whatever the case of the name", () => {
    const found = wakeup({});
    expect(watchOf([wakeup({ number: 2 }), { ...found, status: "fired" }, found], pull(1))).toBe(found);
    expect(watchOf([wakeup({ event: "merged" })], pull(1))).toBeNull();
  });

  it("allows nothing the server did not say", () => {
    expect(watchOptions(wakeup({}))).toEqual({ rerun: 0, repair: false, mergeHead: null });
    expect(watchOptions(wakeup({ watch: { rerun: 2, repair: true, merge: { head_sha: "abc" } } }))).toEqual({ rerun: 2, repair: true, mergeHead: "abc" });
  });

  it("falls back to the usual settings, one value at a time", () => {
    expect(parseWatchSettings(null)).toEqual(DEFAULT_WATCH_SETTINGS);
    expect(parseWatchSettings({ chat_pull_request_watch: { on_open: false, rerun: 99, days: 3, repair: "yes" } })).toEqual({
      ...DEFAULT_WATCH_SETTINGS,
      on_open: false,
      days: 3,
    });
  });
});
