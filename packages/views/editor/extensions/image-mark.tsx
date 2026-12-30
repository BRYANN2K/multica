"use client";

/**
 * The attachment nodes of an editor that lists its attachments in a row
 * outside the text (the chat composer).
 *
 * They stay in the document, so upload, draft and sending work as in every
 * other editor and the Markdown is the same. Only the drawing changes: an image
 * is a small inline "Image #1" mark, and a file draws nothing in the text.
 */
import type { AnyExtension, Editor } from "@tiptap/core";
import Paragraph from "@tiptap/extension-paragraph";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { ImageIcon } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../i18n";
import { FileCardSchema } from "../schema/file-card";
import { ImageSchema } from "../schema/image";

export interface RowAttachment {
  kind: "image" | "file";
  pos: number;
  /** 1-based rank among the images; 0 for a file. */
  number: number;
  url: string;
  filename: string;
  uploading: boolean;
  failed: boolean;
  uploadId: string | null;
}

/** The document's attachments in reading order. */
export function listRowAttachments(doc: PMNode): RowAttachment[] {
  const found: RowAttachment[] = [];
  let images = 0;
  doc.descendants((node, pos) => {
    const image = node.type?.name === "image";
    if (!image && node.type?.name !== "fileCard") return;
    found.push({
      kind: image ? "image" : "file",
      pos,
      number: image ? ++images : 0,
      url: String((image ? node.attrs.src : node.attrs.href) ?? ""),
      filename: String((image ? node.attrs.alt : node.attrs.filename) ?? ""),
      uploading: node.attrs.uploading === true,
      failed: node.attrs.uploadFailed === true,
      uploadId: (node.attrs.uploadId as string | null) ?? null,
    });
  });
  return found;
}

/** Remove one attachment, and one of the two spaces its mark sat between. */
export function removeRowAttachment(editor: Editor, pos: number): void {
  const { doc, tr } = editor.state;
  const node = doc.nodeAt(pos);
  if (!node) return;
  const end = pos + node.nodeSize;
  const spaced =
    node.isInline && doc.textBetween(Math.max(0, pos - 1), pos) === " " &&
    doc.textBetween(end, Math.min(doc.content.size, end + 1)) === " ";
  editor.view.dispatch(tr.delete(pos, spaced ? end + 1 : end));
}

const uploadFailed = {
  default: false,
  rendered: false,
};

const imageNumbers = new Plugin({
  key: new PluginKey("imageNumbers"),
  props: {
    // The number belongs to the document, not to the node: a decoration is
    // what redraws the marks after the one that was removed.
    decorations(state) {
      return DecorationSet.create(
        state.doc,
        listRowAttachments(state.doc)
          .filter((item) => item.kind === "image")
          .map((item) => Decoration.node(item.pos, item.pos + 1, {}, { imageNumber: item.number })),
      );
    },
  },
});

function ImageMarkView({ node, selected, decorations }: NodeViewProps) {
  const { t } = useT("editor");
  const number = decorations.find((d) => d.spec?.imageNumber)?.spec.imageNumber as number | undefined;
  return (
    <NodeViewWrapper as="span" className="inline" data-image-mark="">
      <span
        className={cn(
          "mx-0.5 inline-flex items-center gap-1 rounded-md bg-muted px-1.5 align-baseline text-label leading-5 text-foreground select-none",
          node.attrs.uploadFailed && "text-destructive",
          selected && "ring-1 ring-ring",
        )}
      >
        <ImageIcon aria-hidden className="size-3 shrink-0" />
        {t(($) => $.attachment_row.image_mark, { number: number ?? 1 })}
      </span>
    </NodeViewWrapper>
  );
}

function HiddenFileView() {
  // Inline style: the editor's stylesheet gives every node view a display.
  return <NodeViewWrapper as="div" data-type="fileCard" style={{ display: "none" }} />;
}

export function createAttachmentRowExtensions(): AnyExtension[] {
  return [
    // Tiptap lifts an image that is alone in its paragraph to block level,
    // where an inline image is not allowed.
    Paragraph.extend({
      parseMarkdown(token, helpers) {
        const tokens = token.tokens ?? [];
        if (tokens.length === 1 && tokens[0]?.type === "image") {
          return helpers.createNode("paragraph", undefined, helpers.parseInline(tokens));
        }
        return Paragraph.config.parseMarkdown!.call(this, token, helpers);
      },
    }),
    ImageSchema.extend({
      addAttributes() {
        return { ...this.parent?.(), uploadFailed };
      },
      // An image resized in another editor is a block of its own there.
      parseMarkdown(token, helpers) {
        if (token.resizedImage) {
          const { src, alt, title } = token.attributes as Record<string, unknown>;
          return helpers.createNode("paragraph", undefined, [
            helpers.createNode("image", { src, alt, title }),
          ]);
        }
        return helpers.createNode("image", { src: token.href, title: token.title, alt: token.text });
      },
      renderMarkdown(node, helpers, context) {
        if (node.attrs?.uploadFailed) return "";
        return ImageSchema.config.renderMarkdown!.call(
          this,
          { ...node, attrs: { ...node.attrs, displayWidth: null } },
          helpers,
          context,
        );
      },
      addNodeView() {
        return ReactNodeViewRenderer(ImageMarkView, { as: "span" });
      },
      addProseMirrorPlugins() {
        return [...(this.parent?.() ?? []), imageNumbers];
      },
    }).configure({ inline: true, allowBase64: false }),
    FileCardSchema.extend({
      // Not selectable: a selection nobody can see would be typed over.
      selectable: false,
      addAttributes() {
        return { ...this.parent?.(), uploadFailed };
      },
      addNodeView() {
        return ReactNodeViewRenderer(HiddenFileView, { className: "file-in-row" });
      },
    }),
  ];
}
