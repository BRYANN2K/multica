// @vitest-environment node
import { describe, expect, it } from "vitest";
import { withoutCriteriaBlock } from "./criteria-block";

const table = { criterion: "AC", verdict: "Verdict" } as never;
const read = (text: string) => withoutCriteriaBlock(text, table);

const clean = [
  "The page is slow.",
  "",
  "## Acceptance",
  "",
  "- AC-1: the page opens",
  "  in one second.",
  "- AC-2: it keeps the filter",
  "  - also after a reload",
  "",
  "## Notes",
  "",
  "Ask the team.",
].join("\n");

describe("the description read beside its criteria", () => {
  it("hides a clean block and its heading", () => {
    expect(read(clean)).toBe("The page is slow.\n\n## Notes\n\nAsk the team.");
  });

  it("hides a clean table", () => {
    expect(read("Intro\n\n## Criteria\n\n| Id | Text |\n| --- | --- |\n| AC-1 | opens |")).toBe("Intro");
  });

  it("leaves nothing of a description made only of criteria", () => {
    expect(read("- AC-1: opens\n- AC-2: closes")).toBe("");
    expect(read("## Criteria\n\n- AC-1: opens")).toBe("");
  });

  it.each([
    ["text after the list", "## Criteria\n\n- AC-1: opens\n\nAnd a remark."],
    ["text before the list", "## Criteria\n\nRead this first.\n\n- AC-1: opens"],
    ["an item that is not a criterion", "- AC-1: opens\n- buy milk"],
    ["criteria in two places", "- AC-1: opens\n\n## More\n\n- AC-2: closes"],
    ["ticks", "- [x] AC-1: opens"],
    ["a link", "- AC-1: opens [the page](https://example.com)"],
    ["a code block", "- AC-1: opens\n\n```\nnpm test\n```"],
    ["a criterion said twice", "- AC-1: opens\n- AC-1: closes"],
    ["a third column", "| Id | Text | Owner |\n| --- | --- | --- |\n| AC-1 | opens | us |"],
    ["no criteria", "## Criteria\n\n- it opens"],
  ])("leaves the description whole with %s", (_, text) => {
    expect(read(text)).toBeNull();
  });
});
