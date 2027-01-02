// @vitest-environment node
import { describe, expect, it } from "vitest";
import { withReadMarks, type LineMark } from "./marks";

const say = (mark: LineMark) =>
  mark.type === "state" || mark.type === "source" ? `<${mark.value}>` : mark.type === "objection" ? `<${mark.settled ? "was against" : "against"}> ` : `<${mark.type}> `;

describe("withReadMarks", () => {
  it("says what the lines of a dossier carry, each in its own kind of section", () => {
    const text = [
      "- (exists) above every section stays",
      "## Files {#files .code}",
      "- `src/note.go` (change) keeps (exists) as a word",
      "- src/bare.go (create)",
      "- a sentence that says (change) later",
      "```",
      "- `src/x.go` (change)",
      "```",
      "## Map {#map .diagram}",
      "- **Box** (exists) a line -> Other (create)",
      "- **Bare** -> Other (create)",
      "## Sources {#sources .sources}",
      "- [Guide](https://example.com/a_(b)) \\(official\\) page 3",
      "## Plan {#plan}",
      "- plain (change)",
      "> Objection 1 (open) **Ada**: nothing says why (change)",
      "> Answer **Ben**: it does",
      "> Objection (settled) **Cleo**",
      "> Objection to the plan",
    ].join("\n");
    expect(withReadMarks(text, say).split("\n")).toEqual([
      "- (exists) above every section stays",
      "## Files {#files .code}",
      "- `src/note.go` <change> keeps (exists) as a word",
      "- src/bare.go <create>",
      "- a sentence that says (change) later",
      "```",
      "- `src/x.go` (change)",
      "```",
      "## Map {#map .diagram}",
      "- **Box** <exists> a line -> Other (create)",
      "- **Bare** -> Other (create)",
      "## Sources {#sources .sources}",
      "- [Guide](https://example.com/a_(b)) <official> page 3",
      "## Plan {#plan}",
      "- plain (change)",
      "> <against> **Ada**<objection_says> nothing says why (change)",
      "> <answer> **Ben**<answer_says> it does",
      "> <was against> **Cleo**",
      "> Objection to the plan",
    ]);
  });
});
