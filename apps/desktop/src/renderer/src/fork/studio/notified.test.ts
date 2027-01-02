// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { openNotified } from "./notified";

const at = vi.hoisted(() => ({ frame: "studio", read: vi.fn() }));
vi.mock("@multica/core/window", () => ({ useWindowStore: { getState: () => ({ enabled: true, frame: at.frame }) } }));
vi.mock("@multica/core/workspace", () => ({
  workspaceListOptions: () => ({ queryKey: ["workspaces"], queryFn: async () => [{ id: "ws-1", slug: "acme" }] }),
}));
vi.mock("@multica/views/window/studio-task", () => ({ readTaskStudio: at.read }));

const inbox = "/acme/inbox?issue=i-1";
const go = (over: object = {}, path = inbox) => openNotified(new QueryClient(), { slug: "acme", issueKey: "i-1", ...over }, path);

describe("a notification in the Studio frame", () => {
  beforeEach(() => {
    at.frame = "studio";
    at.read.mockReset().mockResolvedValue({ issue: { id: "i-1", identifier: "ABC-1" } });
  });

  it("leads to the task in its studio", async () => {
    expect(await go()).toBe("/acme/issues/ABC-1");
    expect(at.read).toHaveBeenCalledWith(expect.anything(), "ws-1", "i-1");
  });

  it("leads to the Inbox for a task in no studio, or one that cannot be read", async () => {
    at.read.mockResolvedValue(null);
    expect(await go()).toBe(inbox);
    at.read.mockRejectedValue(new Error("offline"));
    expect(await go()).toBe(inbox);
  });

  it("changes nothing in the other frame, nor for a chat", async () => {
    expect(await go({ issueKey: "" }, "/acme/chat?session=s")).toBe("/acme/chat?session=s");
    at.frame = "window";
    expect(await go()).toBe(inbox);
    expect(at.read).not.toHaveBeenCalled();
  });
});
