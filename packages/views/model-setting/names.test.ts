// @vitest-environment node
import { describe, expect, it } from "vitest";
import { modelLabel } from "./names";

describe("the name of a model", () => {
  it("is the short one, without the tool its logo names", () => {
    expect(modelLabel("claude", "claude-opus-5-6", "Claude Opus 5.6")).toBe("Opus 5.6");
    expect(modelLabel("codex", "gpt-5.6-sol", "GPT-5.6 Sol")).toBe("GPT-5.6 Sol");
    // What is left would be a bare number.
    expect(modelLabel("gemini", "gemini-3", "Gemini 3")).toBe("Gemini 3");
  });

  it("is never an id", () => {
    expect(modelLabel("claude", "claude-opus-5-5")).toBe("Opus 5.5");
    expect(modelLabel("claude", "claude-opus-5-5", "claude-opus-5-5")).toBe("Opus 5.5");
    expect(modelLabel("vibe", "studio/some-model-2-1")).toBe("Some Model 2.1");
  });

  it("is the tool's where the tool picks it", () => {
    expect(modelLabel("vibe", "")).toBe("Mistral Vibe");
  });
});
