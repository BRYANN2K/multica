"use client";

import { useState } from "react";
import type { Editor } from "@tiptap/core";
import { toast } from "sonner";
import { api } from "@multica/core/api";
import type { Attachment } from "@multica/core/types";
import { PASTED_TEXT_FILENAME } from "../../../editor/extensions/file-upload";
import { removeRowAttachment, type RowAttachment } from "../../../editor/extensions/image-mark";
import { useT } from "../../../i18n";

/** Past this, markdown parsing would stall the box: the text goes back as it is. */
const PLAIN_FROM = 50_000;

const isFrom = (url: string, a: Attachment) =>
  [a.markdown_url, a.download_url, a.url, `/api/attachments/${a.id}/download`].includes(url);

/** A long paste became a file. This writes it back where the file stood. */
export function PutBackButton({
  editor,
  item,
  attachments,
}: {
  editor: Editor;
  item: RowAttachment;
  attachments: readonly Attachment[];
}) {
  const { t } = useT("model");
  const [busy, setBusy] = useState(false);
  const attachment = attachments.find((a) => isFrom(item.url, a));
  if (item.filename !== PASTED_TEXT_FILENAME || item.uploading || item.failed || !attachment) return null;

  const putBack = async () => {
    setBusy(true);
    try {
      const { text } = await api.getAttachmentTextContent(attachment.id);
      // The draft kept moving while the text came: find the file where it is now.
      let pos = -1;
      editor.state.doc.descendants((node, at) => {
        if (pos < 0 && node.type.name === "fileCard" && node.attrs.href === item.url) pos = at;
      });
      if (pos < 0) return;
      removeRowAttachment(editor, pos);
      const at = Math.min(pos, editor.state.doc.content.size);
      editor
        .chain()
        .focus()
        .insertContentAt(
          at,
          text.length > PLAIN_FROM
            ? text.split("\n").map((line) => ({ type: "paragraph", content: line ? [{ type: "text", text: line }] : [] }))
            : text,
          text.length > PLAIN_FROM ? undefined : { contentType: "markdown" },
        )
        .run();
    } catch {
      toast.error(t(($) => $.put_back_failed));
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => void putBack()}
      className="cursor-pointer rounded-sm text-micro text-muted-foreground underline underline-offset-2 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring disabled:cursor-default disabled:opacity-60 motion-reduce:transition-none"
    >
      {t(($) => $.put_back)}
    </button>
  );
}
