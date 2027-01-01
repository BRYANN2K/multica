// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import { createEditorExtensions } from "../../editor/extensions";
import { preprocessMarkdown } from "../../editor/utils/preprocess";
import { resetLiveContextMemory, useLiveContext } from "./chat-live-context";

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
  document.body.innerHTML = "";
  resetLiveContextMemory();
});

// What the composer's draft holds once the real editor has rewritten a restored message.
function throughEditor(markdown: string): string {
  const element = document.createElement("div");
  document.body.appendChild(element);
  editor = new Editor({
    element,
    extensions: createEditorExtensions({
      placeholder: "",
      disableMentions: true,
      enableSlashCommands: false,
      onUploadFileRef: { current: undefined },
    }),
  });
  editor.commands.setContent(preprocessMarkdown(markdown, { cdnDomain: "" }), { contentType: "markdown" });
  return editor.getMarkdown();
}

describe("a sent context line after the editor rewrites it", () => {
  it.each([
    { key: "a", label: "Home", href: "https://design.example.com/c/ab-C_1?frame=f_1&element=e-2" },
    { key: "b", label: "Card [v2] *new* <b>", detail: "Hero_title (main)", href: "https://design.example.com/c/a_b?frame=f1" },
    { key: "c", label: "Page", href: "http://example.com:8443/docs/a_(b)" },
  ])("is still recognised: $label", (context) => {
    const sent = renderHook(() => useLiveContext(context, "s1", "")).result.current.atSend().apply("make it_bigger");
    // A fresh memory, as after a reload.
    resetLiveContextMemory();

    const draft = throughEditor(sent);
    const { result } = renderHook(() => useLiveContext(context, "s1", draft));

    expect(result.current.attached, draft).toBeNull();
    expect(result.current.atSend().apply(draft)).toBe(draft);
  });
});
