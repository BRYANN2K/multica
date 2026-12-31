// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { clearWorkspaceStorage } from "../platform/storage-cleanup";
import { defaultStorage } from "../platform/storage";
import { setCurrentWorkspace } from "../platform/workspace-storage";
import { useDraftChatModel } from "./model";

const choice = { agent_id: "a1", provider: "claude", model: "haiku", thinking_level: "", service_tier: "" };
const settle = () => new Promise((done) => setTimeout(done, 0));

async function enter(slug: string) {
  setCurrentWorkspace(slug, `ws-${slug}`);
  await settle();
}

describe("the model chosen before a discussion exists", () => {
  beforeEach(async () => {
    localStorage.clear();
    useDraftChatModel.setState({ draft: null });
    await enter("acme");
  });

  it("survives a reload, in its own workspace only", async () => {
    useDraftChatModel.getState().setDraft(choice);

    await enter("other");
    expect(useDraftChatModel.getState().draft).toBeNull();

    // Coming back reads it from storage, as a reload does.
    await enter("acme");
    expect(useDraftChatModel.getState().draft).toEqual(choice);
  });

  it("goes with the workspace's other drafts", () => {
    useDraftChatModel.getState().setDraft(choice);
    clearWorkspaceStorage(defaultStorage, "acme");
    expect(defaultStorage.getItem("multica_chat_model_draft:acme")).toBeNull();
  });
});
