import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { HEADING_MARK } from "@multica/core/dossier";

const KEY = new PluginKey<DecorationSet>("headingMark");

function marksOf(doc: PMNode): DecorationSet {
  const found: Decoration[] = [];
  doc.forEach((node, pos) => {
    if (node.type.name !== "heading") return;
    const text = node.textContent;
    const mark = HEADING_MARK.exec(text);
    // Only a heading of plain text: an inline node would move the offsets.
    if (!mark || text.length !== node.content.size) return;
    found.push(
      Decoration.inline(pos + 1 + mark.index, pos + 1 + text.length, {
        class: "text-micro font-normal text-muted-foreground opacity-60",
        "data-heading-mark": "true",
      }),
    );
  });
  return DecorationSet.create(doc, found);
}

/** Quiets the key a dossier's heading carries (`{#criteria .criteria}`). It stays there to be seen: erasing it unseen would lose the section. */
export const HeadingMarkExtension = Extension.create({
  name: "headingMark",

  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: KEY,
        state: {
          init: (_, { doc }) => marksOf(doc),
          apply: (tr, prev) => (tr.docChanged ? marksOf(tr.doc) : prev),
        },
        props: { decorations: (state) => KEY.getState(state) },
      }),
    ];
  },
});
