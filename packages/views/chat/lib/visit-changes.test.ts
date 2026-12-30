// @vitest-environment node
import { describe, expect, it } from "vitest";
import { useDiscussionStore } from "@multica/core/chat/discussion-store";
import { changesSince } from "./visit-changes";

const before = { at: "2026-01-01T10:00:00Z", pulls: { "acme/app#1": "open" }, tasks: { "ACM-1": "todo" } };
const turn = (created_at: string, role = "assistant") => ({ role, created_at });

describe("changesSince", () => {
  it("says nothing on a first visit or when nothing moved", () => {
    expect(changesSince(undefined, before, [turn("2026-01-02T00:00:00Z")])).toBeNull();
    expect(changesSince(before, before, [turn("2026-01-01T09:00:00Z")])).toBeNull();
  });

  it("lists moved states and the answers that came in", () => {
    const changes = changesSince(
      before,
      { pulls: { "acme/app#1": "merged", "acme/app#2": "open" }, tasks: { "ACM-1": "done" } },
      [turn("2026-01-01T11:00:00Z"), turn("2026-01-01T11:00:00Z", "user")],
    );
    expect(changes).toEqual({
      pulls: [{ key: "acme/app#1", state: "merged" }],
      tasks: [{ ref: "ACM-1", status: "done" }],
      turns: 1,
    });
  });

  it("keeps what was not read again and drops the oldest chats", () => {
    const { see } = useDiscussionStore.getState();
    see("first", before);
    see("first", { at: "2026-01-02T00:00:00Z", pulls: {}, tasks: {} });
    expect(useDiscussionStore.getState().visits.first?.pulls).toEqual(before.pulls);
    for (let i = 0; i < 100; i++) see(`s${i}`, before);
    expect(useDiscussionStore.getState().visits.first).toBeUndefined();
    expect(Object.keys(useDiscussionStore.getState().visits)).toHaveLength(100);
  });
});
