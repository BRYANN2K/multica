// @vitest-environment node
import { describe, expect, it } from "vitest";
import cases from "./format-cases.json";
import { composeDossier, isDossier, parseDossier, withoutHeadingMarks } from "./format";
import {
  bySeverity,
  chooseOption,
  parseCriteria,
  parseFindings,
  parseItems,
  parseOptions,
  parseSources,
  writeFindings,
} from "./kinds";

describe("a dossier in a description", () => {
  it.each(cases)("$name", ({ markdown, preamble, sections }) => {
    const read = parseDossier(markdown);
    expect(read.preamble.replaceAll("\r", "")).toBe(preamble);
    expect(read.sections.map((s) => ({ ...s, body: s.body.replaceAll("\r", "") }))).toEqual(sections);
    expect(isDossier(markdown)).toBe(sections.length > 0);
  });

  it("reads back what it composes, in any language", () => {
    const written = composeDossier("Une demande.", [
      { key: "pitch", title: "Pitch" },
      { key: "pistes", title: "Pistes {à} comparer", kind: "options" },
      { key: "sources", title: "ソース", kind: "sources", body: "- [a](https://example.com)" },
    ]);
    expect(parseDossier(written).sections.map((s) => [s.key, s.title, s.kind])).toEqual([
      ["pitch", "Pitch", "text"],
      ["pistes", "Pistes à comparer", "options"],
      ["sources", "ソース", "sources"],
    ]);
    expect(parseDossier(written).preamble).toBe("Une demande.");
  });

  it("is read without the marks of its headings, line for line", () => {
    const text = "Say {#this}\n\n## One {#one .list}\r\n- {#a}\n\n### B {.chosen}\n\n```\n## Two {#two}\n```\n\n## A {set}";
    expect(withoutHeadingMarks(text.replace("\r", ""))).toBe(
      "Say {#this}\n\n## One\n- {#a}\n\n### B\n\n```\n## Two {#two}\n```\n\n## A {set}",
    );
  });

  it("stays fast and whole on a very long dossier", () => {
    const sections = Array.from({ length: 24 }, (_, i) => ({
      key: `s${i}`,
      title: `Section ${i}`,
      kind: "list",
      body: Array.from({ length: 300 }, (_, n) => `- line ${n} of section ${i}`).join("\n"),
    }));
    const read = parseDossier(composeDossier("x".repeat(20_000), sections));
    expect(read.sections).toHaveLength(24);
    expect(parseItems(read.sections[23]!.body)).toHaveLength(300);
  });
});

describe("what a section holds", () => {
  it("reads criteria with their numbers", () => {
    expect(parseCriteria("- AC-1: When a, the system shall b.\n- [ ] **AC-2** c")).toEqual([
      { number: "AC-1", text: "When a, the system shall b." },
      { number: "AC-2", text: "c" },
    ]);
  });

  it("compares options and records the choice with its reason", () => {
    const body = "Two ways.\n\n### Keep\n\nCheap.\n\n### Replace\n\nClean.\n";
    const chosen = chooseOption(body, 1, "Less to maintain.\nFewer bugs.");
    const read = parseOptions(chosen);
    expect(read.intro).toBe("Two ways.");
    expect(read.options).toEqual([
      { title: "Keep", body: "Cheap.", chosen: false, reason: "" },
      { title: "Replace", body: "Clean.", chosen: true, reason: "Less to maintain.\nFewer bugs." },
    ]);
    // Choosing again moves the choice and drops the old reason.
    expect(parseOptions(chooseOption(chosen, 0, "Later.")).options.map((o) => [o.chosen, o.reason])).toEqual([
      [true, "Later."],
      [false, ""],
    ]);
  });

  it("shows sources as foreign text and opens only web addresses", () => {
    expect(
      parseSources(
        "- [The **spec**](https://example.com/s) — final state\n- https://example.com/b\n- [run](javascript:alert(1)) no\n- a book",
      ),
    ).toEqual([
      { label: "The **spec**", url: "https://example.com/s", note: "final state", type: null },
      { label: "https://example.com/b", url: "https://example.com/b", note: "", type: null },
      expect.objectContaining({ label: "run", url: null }),
      { label: "a book", url: null, note: "", type: null },
    ]);
  });

  it("keeps findings by place, not by column titles, and rewrites the table alone", () => {
    const body =
      "Found:\n\n| N | Gravité | Constat | Source | Preuve | Studio | Garder |\n|---|---|---|---|---|---|---|\n" +
      "| F1 | low | Slow \\| page | a.md | 3s | Make | yes |\n| F2 | HIGH | Lost data | b.go | log | Fix | no |\n| F1 | odd | Twin | | | | |";
    const read = parseFindings(body);
    expect(read.map((f) => [f.id, f.severity, f.title, f.kept])).toEqual([
      ["F1", "low", "Slow | page", true],
      ["F2", "high", "Lost data", false],
      ["F1+", "", "Twin", true],
    ]);
    expect(bySeverity(read).map((f) => f.id)).toEqual(["F2", "F1", "F1+"]);
    const written = writeFindings(body, read.map((f) => ({ ...f, kept: true })));
    expect(written.startsWith("Found:")).toBe(true);
    expect(parseFindings(written)).toEqual(read.map((f) => ({ ...f, kept: true, title: f.title.replace("|", "｜") })));
  });
});
