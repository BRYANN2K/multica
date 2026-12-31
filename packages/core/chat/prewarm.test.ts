// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createStore } from "zustand/vanilla";

const prewarm = vi.fn((..._args: unknown[]) => Promise.resolve());
vi.mock("../api", () => ({ api: { prewarmChatSession: (...args: unknown[]) => prewarm(...args) } }));

import { useAgentPrewarmStore, watchDraftsForPrewarm } from "./prewarm";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

function drafts() {
  const store = createStore<{ inputDrafts: Record<string, string> }>(() => ({ inputDrafts: {} }));
  watchDraftsForPrewarm(store);
  return (inputDrafts: Record<string, string>) => store.setState({ inputDrafts });
}

beforeEach(() => {
  prewarm.mockClear();
  useAgentPrewarmStore.setState({ enabled: true, idleSeconds: 120 });
});

describe("watchDraftsForPrewarm", () => {
  it("is off by default", () => {
    useAgentPrewarmStore.setState(useAgentPrewarmStore.getInitialState());
    drafts()({ [A]: "h" });
    expect(prewarm).not.toHaveBeenCalled();
  });

  it("asks once when a draft is begun, not on each keystroke or retype", () => {
    const write = drafts();
    write({ [A]: "h" });
    write({ [A]: "he" });
    write({ [A]: "" });
    write({ [A]: "h" });
    expect(prewarm.mock.calls).toEqual([[A, 120]]);
  });

  it("ignores restored drafts and a discussion that does not exist yet", () => {
    const write = drafts();
    write({ [A]: "one", [B]: "two" });
    write({ [A]: "one", [B]: "two", __new__: "three" });
    expect(prewarm).not.toHaveBeenCalled();
  });
});
