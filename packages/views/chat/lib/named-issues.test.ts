// @vitest-environment node
import { describe, expect, it } from "vitest";
import { placeNamedIssues } from "./named-issues";

const id = "11111111-1111-4111-8111-111111111111";
const answer = (messageId: string, content: string) => ({ id: messageId, role: "assistant", content });

describe("placeNamedIssues", () => {
  it("puts each task under the last answer that names it", () => {
    const placed = placeNamedIssues(
      [answer("a", "ACM-1 and ACM-2 are ready."), answer("b", "ACM-1 is done, ACM-1 really.")],
      "ACM",
    );
    expect(placed.get("a")).toEqual(["ACM-2"]);
    expect(placed.get("b")).toEqual(["ACM-1"]);
  });

  it("treats a mention and its identifier as one task", () => {
    const placed = placeNamedIssues(
      [answer("a", `See [ACM-3](mention://issue/${id}).`), answer("b", "ACM-3 moved.")],
      "ACM",
    );
    expect([...placed]).toEqual([["b", [id]]]);
  });

  it("skips code, branches, other prefixes and the person's own messages", () => {
    const placed = placeNamedIssues(
      [
        answer("a", "Run `ACM-9` on feat/ACM-8-x, see XACM-7.\n```\nACM-6\n```"),
        { id: "u", role: "user", content: "ACM-5" },
      ],
      "ACM",
    );
    expect(placed.size).toBe(0);
  });

  it("reads only mentions while the prefix is unknown", () => {
    expect(placeNamedIssues([answer("a", "ACM-1")], undefined).size).toBe(0);
  });
});
