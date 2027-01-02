// @vitest-environment node
import { describe, expect, it } from "vitest";
import { FindingResultsSchema, HandoffResultSchema, IssueHandoffsSchema } from "./schema";

const link = { id: "l1", kind: "passed", target: { id: "i2", identifier: "ABC-2" }, to_studio: { workflow_id: "w2" } };

describe("the links between tasks", () => {
  it("keeps the links it can read and leaves out the others", () => {
    const read = IssueHandoffsSchema.parse({ came_from: null, came_out: [link, { id: "l2" }, 4, { ...link, id: "l3", kind: "later kind" }] });
    expect(read.came_from).toEqual([]);
    expect(read.came_out.map((l) => l.id)).toEqual(["l1", "l3"]);
    expect(read.came_out[0]).toMatchObject({ source: null, from_studio: null, to_studio: { workflow_id: "w2", name: null } });
  });

  it("refuses an answer that does not say which task was made", () => {
    expect(HandoffResultSchema.safeParse({ created: true }).success).toBe(false);
    expect(HandoffResultSchema.parse({ link }).link.target.id).toBe("i2");
    expect(FindingResultsSchema.safeParse({ results: [{ key: "F1", created: true }] }).success).toBe(false);
  });
});
