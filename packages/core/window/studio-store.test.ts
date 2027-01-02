// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";
import { useStudioStore } from "./studio-store";

const state = () => useStudioStore.getState();

describe("studio store", () => {
  beforeEach(() => useStudioStore.setState({ layouts: {}, browserChat: {} }));

  it("keeps the side and the width of each studio apart", () => {
    state().setSide("wf-a", "chat");
    state().setWidth("wf-a", 480);
    state().setSide("wf-b", "view");
    expect(state().layouts).toEqual({ "wf-a": { side: "chat", width: 480 }, "wf-b": { side: "view" } });
    state().setWidth("wf-a", undefined);
    expect(state().layouts["wf-a"]).toEqual({ side: "chat", width: undefined });
  });

  it("forgets the oldest tasks past its bound, never the last one touched", () => {
    for (let i = 0; i < 205; i++) state().setBrowserChat(`task-${i}`, true);
    state().setBrowserChat("task-5", false);
    const kept = Object.keys(state().browserChat);
    expect(kept).toHaveLength(200);
    expect(kept.at(-1)).toBe("task-5");
    expect(state().browserChat["task-0"]).toBeUndefined();
  });
});
