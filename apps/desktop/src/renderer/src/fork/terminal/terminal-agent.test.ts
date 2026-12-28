import { describe, expect, it } from "vitest";
import type { Agent } from "@multica/core/types";
import { agentForProgram, handOverMessage } from "./terminal-agent";

const agents = [{ name: "Burner" }, { name: "Alt" }] as Agent[];

describe("handing a terminal to an agent", () => {
  it("offers the agent named like the program", () => {
    expect(agentForProgram(agents, "burner")?.name).toBe("Burner");
    expect(agentForProgram(agents, "zsh")).toBeNull();
    expect(agentForProgram(agents, "")).toBeNull();
  });

  it("names the terminal to drive", () => {
    const message = handOverMessage("Test it", "t-1", "burner");
    expect(message.startsWith("Test it\n")).toBe(true);
    expect(message).toContain("`t-1`, where `burner` is running");
  });
});
