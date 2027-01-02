import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { createEditorExtensions } from ".";

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
  document.body.innerHTML = "";
});

function open(markdown: string) {
  const element = document.createElement("div");
  document.body.appendChild(element);
  editor = new Editor({
    element,
    extensions: createEditorExtensions({
      placeholder: "",
      disableMentions: true,
      onUploadFileRef: { current: undefined },
      sayDossierMark: (mark) => ("value" in mark ? `[${mark.value}]` : `[${mark.type}]`),
    }),
    content: markdown,
    contentType: "markdown",
  } as never);
  return editor;
}
const marks = () => [...document.querySelectorAll<HTMLElement>(".dossier-mark")].map((mark) => [mark.textContent, mark.dataset.say]);

describe("the marks of a dossier in the editor", () => {
  it("covers each with the reader's words, exactly, and keeps the text", () => {
    const text = [
      "- `a.go` (exists) before any section",
      "",
      "## Files {#files .code}",
      "",
      "- `src/note.go` (change) what it does",
      "",
      "## Sources {#sources .sources}",
      "",
      "- [Guide](https://example.com/a) (official)",
      "",
      "> Objection 1 (open) **Ada**: nothing says why",
      "> Answer **Ben**: it does",
    ].join("\n");
    open(text);
    expect(marks()).toEqual([
      ["(change)", "[change]"],
      ["(official)", "[official]"],
      ["Objection 1 (open) ", "[objection]"],
      [": ", "[objection_says]"],
      ["Answer ", "[answer]"],
      [": ", "[answer_says]"],
    ]);
    expect(editor!.getText()).toContain("(change) what it does");
  });

  it("marks nothing in a text that is no dossier", () => {
    open("## Files\n\n- `src/note.go` (change)\n\n> Objection 1 (open) **Ada**: why");
    expect(marks()).toEqual([]);
  });
});
