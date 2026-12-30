// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { ChatMessage } from "@multica/core/types";
import { chatFindUnits } from "./find-units";

const message = (id: string, content: string, more: Partial<ChatMessage> = {}) =>
  ({ id, content, role: "assistant", ...more }) as ChatMessage;

describe("chatFindUnits", () => {
  it("lists every readable message, lower-cased and without markup marks", () => {
    const units = chatFindUnits([
      message("a", "The **Build** passed"),
      message("b", "Wake up", { message_kind: "wakeup" }),
      message("c", "Broke", { failure_reason: "timeout" }),
    ]);
    expect(units.map((unit) => unit.key)).toEqual(["a"]);
    // Cut like the rendered text nodes, so counts match what can be painted.
    expect(units[0]!.text).toContain("build");
    expect(units[0]!.text).not.toContain("*");
  });
});
