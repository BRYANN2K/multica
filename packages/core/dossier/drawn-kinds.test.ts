// @vitest-environment node
import { describe, expect, it } from "vitest";
import { diagramPlaces, parseCode, parseDiagram, splitList } from "./kinds";

describe("the files read", () => {
  it("reads the path, its state and what it does", () => {
    expect(
      parseCode("- `a/note.go` (exists) Prepares the note\n- `b dir/Sent.tsx` (CHANGE): Shows it (create) here\n- c_d/new.go (create)\n* `e.go` — reads (only) it\n- `f.go`"),
    ).toEqual([
      { path: "a/note.go", state: "exists", note: "Prepares the note" },
      { path: "b dir/Sent.tsx", state: "change", note: "Shows it (create) here" },
      { path: "c_d/new.go", state: "create", note: "" },
      { path: "e.go", state: null, note: "reads (only) it" },
      { path: "f.go", state: null, note: "" },
    ]);
    expect(parseCode("- `a.go` writes one (create)")[0]).toEqual({ path: "a.go", state: null, note: "writes one (create)" });
    expect(parseCode("")).toEqual([]);
  });
});

describe("words around the list", () => {
  it("are no file and no box, and are kept", () => {
    const body = "How it goes today:\n\n- **A** one\n  and more\n- **B**\n\n```\n- **C**\n```\n\nTo be seen.";
    expect(parseDiagram(body).map((b) => [b.title, b.note])).toEqual([["A", "one and more"], ["B", ""]]);
    expect(splitList(body).around).toBe("How it goes today:\n\n\n```\n- **C**\n```\n\nTo be seen.");
    expect(parseCode("Nothing read yet.")).toEqual([]);
  });
});

describe("a diagram", () => {
  const links = (body: string) => parseDiagram(body).map((b) => [b.title, b.to]);

  it("leads from each box to the next", () => {
    expect(parseDiagram("1. **Sent** never changed\n2. **Fix it** (create) the missing link\n3. Plain: a note\n4. Bare")).toEqual([
      { title: "Sent", note: "never changed", state: null, to: [1] },
      { title: "Fix it", note: "the missing link", state: "create", to: [2] },
      { title: "Plain", note: "a note", state: null, to: [3] },
      { title: "Bare", note: "", state: null, to: [] },
    ]);
  });

  it("keeps every branch, return and end", () => {
    expect(links("- **A** x -> B; c\n- **B** ->\n- **C** → a\n- **D** -\\> D")).toEqual([["A", [1, 2]], ["B", []], ["C", [0]], ["D", [3]]]);
  });

  it("makes a box of a name no line has, and never loses the arrow", () => {
    expect(links("- **A** -> Élan; 支払い\n- **B** -> élan")).toEqual([["A", [2, 3]], ["B", [2]], ["Élan", []], ["支払い", []]]);
  });

  it.each([[1, 4], [8, 4], [9, 4], [30, 3], [5, 1], [2, 0]])("places %i boxes on %i columns, each beside the one before", (count, columns) => {
    const places = diagramPlaces(count, columns);
    expect(new Set(places.map((p) => `${p.row}:${p.column}`)).size).toBe(count);
    for (let i = 1; i < count; i++) {
      expect(Math.abs(places[i]!.row - places[i - 1]!.row) + Math.abs(places[i]!.column - places[i - 1]!.column)).toBe(1);
    }
  });
});
