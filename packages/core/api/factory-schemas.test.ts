// @vitest-environment node
import { describe, expect, it } from "vitest";
import { EMPTY_ISSUE_VERDICTS, IssueVerdictsSchema } from "./factory-schemas";
import { parseWithFallback } from "./schema";

const line = { id: "v1", criterion: "AC-1", result: "pass", author_type: "agent" };
const read = (raw: unknown) => parseWithFallback(raw, IssueVerdictsSchema, EMPTY_ISSUE_VERDICTS, { endpoint: "GET /verdicts" });

describe("IssueVerdictsSchema", () => {
  it("reads an answer with or without cases, and drops a kind it does not know", () => {
    expect(read({ verdicts: [line] })).toMatchObject({ verdicts: [{ criterion: "AC-1" }], cases: [], unreadable: false });
    expect(read({ verdicts: [], cases: [{ ...line, kind: "case" }, { ...line, kind: "later" }] })).toMatchObject({ cases: [{ kind: "case" }], unreadable: false });
  });

  it.each([
    ["no list", {}],
    ["a list that is not one", { verdicts: "none" }],
    ["a line without its criterion", { verdicts: [line, { id: "v2", result: "fail" }] }],
    ["a case without its text", { verdicts: [line], cases: [{ id: "c", kind: "case", result: "fail", blocking: true }] }],
    ["no object", "down"],
  ])("says that it could not read %s", (_, raw) => {
    expect(read(raw).unreadable).toBe(true);
  });
});
