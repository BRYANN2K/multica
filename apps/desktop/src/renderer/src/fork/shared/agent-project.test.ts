import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { agentTaskSnapshotOptions } from "@multica/core/agents";
import { chatSessionsOptions } from "@multica/core/chat/queries";
import { agentListOptions } from "@multica/core/workspace/queries";
import { openIssuesOptions } from "@multica/views/projects/plan";
import { agentProject } from "./agent-project";

function seeded(tasks: object[]) {
  const client = new QueryClient();
  client.setQueryData(agentListOptions("ws").queryKey, [{ id: "a1", name: "Builder" }] as never);
  client.setQueryData(openIssuesOptions("ws").queryKey, [
    { id: "i1", project_id: "shop" },
    { id: "i2", project_id: "ops" },
  ] as never);
  client.setQueryData(chatSessionsOptions("ws").queryKey, [{ id: "s1", project_id: "shop" }] as never);
  client.setQueryData(agentTaskSnapshotOptions("ws").queryKey, tasks as never);
  return client;
}
const run = (over: object) => ({ agent_id: "a1", status: "running", issue_id: "", ...over });

describe("agentProject", () => {
  it("is the project of what the agent runs", () => {
    expect(agentProject(seeded([run({ issue_id: "i1" }), run({ chat_session_id: "s1" })]), "ws", "Builder")).toBe("shop");
  });

  it("cannot be told across two projects, from a finished run or for a stranger", () => {
    expect(agentProject(seeded([run({ issue_id: "i1" }), run({ issue_id: "i2" })]), "ws", "Builder")).toBeUndefined();
    expect(agentProject(seeded([run({ issue_id: "i1", status: "completed" })]), "ws", "Builder")).toBeUndefined();
    expect(agentProject(seeded([run({ issue_id: "i1" })]), "ws", "Someone")).toBeUndefined();
  });
});
