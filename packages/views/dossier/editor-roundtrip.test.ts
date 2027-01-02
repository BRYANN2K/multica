/**
 * A dossier is kept in the task's description, which people also edit in the
 * description editor: what that editor writes back must still read the same.
 */
import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { composeDossier, parseCode, parseDiagram, parseDossier, parseFindings, parseOptions, parseSources, splitObjections, writeFindings, chooseOption } from "@multica/core/dossier";
import { createEditorExtensions } from "../editor/extensions";
import { preprocessMarkdown } from "../editor/utils/preprocess";

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
  document.body.innerHTML = "";
});

function saved(markdown: string): string {
  const element = document.createElement("div");
  document.body.appendChild(element);
  editor = new Editor({ element, extensions: createEditorExtensions({} as never) });
  editor.commands.setContent(preprocessMarkdown(markdown, {} as never), { contentType: "markdown" });
  return editor.getMarkdown();
}

describe("the marks of a heading", () => {
  it("stay in the editor, quieter than the title", () => {
    saved("## Criteria {#criteria .criteria}\n\nAbout {#nothing}");
    const marks = [...document.querySelectorAll("[data-heading-mark]")].map((m) => m.textContent);
    expect(marks).toEqual([" {#criteria .criteria}"]);
  });
});

describe("a dossier through the description editor", () => {
  it("keeps the files read, and every box and arrow of a diagram", () => {
    const code = "- `core/_note_*.go` (exists) Prepares it\n- `ui/Sent.tsx` (change) Shows <why>";
    const flow = "- **Sent** never changed\n- **Refused | late** (create) a_b -> Sent; R&D\n- **Stop** ->\n- **Last**";
    for (const marker of ["-", "1."]) {
      const body = flow.replace(/^-/gm, marker);
      const after = parseDossier(saved(composeDossier("", [
        { key: "code", title: "Code", kind: "code", body: code },
        { key: "flow", title: "Flow", kind: "diagram", body },
      ]))).sections;
      expect(after.map((s) => s.kind)).toEqual(["code", "diagram"]);
      expect(parseCode(after[0]!.body)).toEqual(parseCode(code));
      expect(parseDiagram(after[1]!.body)).toEqual(parseDiagram(flow));
      editor?.destroy();
    }
  });

  it("keeps every objection, and what kind of source a line names", () => {
    const body = "> Objection 1 (open) **Ada (QA)**: a\\_b is R&amp;D &lt;b&gt;, \\*really\\*\n\n> Objection 2 (settled) **佐藤**: だめ\n\nThe pitch.";
    const sources = "- [Spec](https://example.com/s) (official) the rule";
    const after = parseDossier(saved(composeDossier("", [{ key: "a", title: "A", body }, { key: "b", title: "B", kind: "sources", body: sources }]))).sections;
    expect(splitObjections(after[0]!.body)).toEqual(splitObjections(body));
    expect(splitObjections(body).objections[0]).toEqual({ number: 1, settled: false, by: "Ada (QA)", text: "a_b is R&D <b>, *really*" });
    expect(parseSources(after[1]!.body)).toEqual([{ label: "Spec", url: "https://example.com/s", note: "the rule", type: "official" }]);
  });

  it("keeps its keys, kinds, choice and findings", () => {
    const findings = writeFindings("", [
      { id: "F1", severity: "high", title: "Lost | data", source: "a.go", evidence: "log_line", studio: "Make", kept: true },
    ]);
    const options = chooseOption("### Keep\n\nCheap.\n\n### Replace\n\nClean.", 1, "Less to do.");
    const dossier = composeDossier("The request.", [
      { key: "pitch", title: "Pitch", body: "Hello **there**" },
      { key: "not_seen", title: "Not looked at", kind: "unchecked", body: "- the logs" },
      { key: "options", title: "Options", kind: "options", body: options },
      { key: "sources", title: "Sources", kind: "sources", body: "- [Spec](https://example.com/s) — final" },
      { key: "criteria", title: "Criteria", kind: "criteria", body: "- AC-1: works" },
      { key: "found", title: "Findings", kind: "findings", body: findings },
      { key: "empty", title: "Empty" },
    ]);
    const before = parseDossier(dossier);
    const after = parseDossier(saved(dossier));
    expect(after.sections.map((s) => [s.key, s.kind, s.title])).toEqual(before.sections.map((s) => [s.key, s.kind, s.title]));
    expect(after.preamble).toBe("The request.");
    const body = (key: string) => after.sections.find((s) => s.key === key)!.body;
    expect(parseOptions(body("options")).options.map((o) => [o.title, o.chosen, o.reason])).toEqual([
      ["Keep", false, ""],
      ["Replace", true, "Less to do."],
    ]);
    expect(parseFindings(body("found"))).toEqual(parseFindings(findings));
    expect(parseFindings(body("found"))[0]?.title).toBe("Lost ｜ data");
    expect(parseSources(body("sources"))).toEqual([{ label: "Spec", url: "https://example.com/s", note: "final", type: null }]);
    expect(body("empty")).toBe("");
  });
});
