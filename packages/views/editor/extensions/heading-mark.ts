import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { HEADING_MARK, headingKind, itemMarks, quoteMarks, type FoundMark, type LineMark } from "@multica/core/dossier";

const KEY = new PluginKey<DecorationSet>("headingMark");

interface HeadingMarkOptions {
  /** What a mark of a dossier's line is called in the reader's language; without it the mark is shown as written. */
  say?: (mark: LineMark) => string;
}

/** The text of a block where every inline node that is no text counts for one, as its place does. */
const textOf = (node: PMNode) => node.textBetween(0, node.content.size, undefined, "\n");

function marksOf(doc: PMNode, say: HeadingMarkOptions["say"]): DecorationSet {
  const found: Decoration[] = [];
  const replace = (start: number, marks: readonly FoundMark[]) => {
    for (const { from, to, mark } of marks) {
      found.push(
        Decoration.inline(start + from, start + to, {
          class: "dossier-mark",
          "data-dossier-mark": mark.type,
          ...("value" in mark ? { "data-value": mark.value } : {}),
          ...("settled" in mark && mark.settled ? { "data-settled": "true" } : {}),
          "data-say": say!(mark),
        }),
      );
    }
  };
  let kind: ReturnType<typeof headingKind> = null;
  doc.forEach((node, pos) => {
    if (node.type.name === "heading") {
      const text = node.textContent;
      const mark = HEADING_MARK.exec(text);
      // Only a heading of plain text: an inline node would move the offsets.
      if (!mark || text.length !== node.content.size) return;
      if (node.attrs.level === 2) kind = headingKind(text) ?? kind;
      found.push(
        Decoration.inline(pos + 1 + mark.index, pos + 1 + text.length, {
          class: "text-micro font-normal text-muted-foreground opacity-60",
          "data-heading-mark": "true",
        }),
      );
      return;
    }
    if (!say || kind === null) return;
    if (node.type.name === "blockquote") {
      node.descendants((block, at) => {
        if (!block.isTextblock) return true;
        // A quote of several lines can be one paragraph.
        let from = 0;
        for (const line of textOf(block).split("\n")) {
          replace(pos + 2 + at + from, quoteMarks(line));
          from += line.length + 1;
        }
        return false;
      });
      return;
    }
    if (!["bulletList", "orderedList", "taskList"].includes(node.type.name)) return;
    node.forEach((item, at) => {
      const line = item.firstChild;
      if (line?.isTextblock) replace(pos + at + 3, itemMarks(textOf(line), kind));
    });
  });
  return DecorationSet.create(doc, found);
}

/**
 * Quiets the key a dossier's heading carries (`{#criteria .criteria}`), and shows
 * the marks of its lines in words. What is written stays there: broken by a
 * keystroke, it is seen again as it is.
 */
export const HeadingMarkExtension = Extension.create<HeadingMarkOptions>({
  name: "headingMark",

  addOptions: () => ({}),

  addProseMirrorPlugins() {
    const { say } = this.options;
    return [
      new Plugin<DecorationSet>({
        key: KEY,
        state: {
          init: (_, { doc }) => marksOf(doc, say),
          apply: (tr, prev) => (tr.docChanged ? marksOf(tr.doc, say) : prev),
        },
        props: { decorations: (state) => KEY.getState(state) },
      }),
    ];
  },
});
