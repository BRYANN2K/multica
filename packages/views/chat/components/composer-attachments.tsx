"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { Editor } from "@tiptap/core";
import { Loader2, RotateCcw, X } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { AttachmentPreviewModal, fileIcon } from "../../editor";
import { useInlineImage } from "../../editor/attachment";
import type { PreviewSource } from "../../editor/attachment-preview-modal";
import {
  listRowAttachments,
  removeRowAttachment,
  type RowAttachment,
} from "../../editor/extensions/image-mark";
import { useT } from "../../i18n";

const REMOVE_CLASS =
  "absolute -top-1.5 -right-1.5 grid size-4.5 cursor-pointer place-items-center rounded-full border border-surface-border bg-background text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";

/**
 * What is attached to the message, above the text: images as numbered
 * thumbnails, then files. The document is the list; this only draws it.
 */
export function ComposerAttachments({
  editor,
  onRetry,
  fileAction,
}: {
  editor: Editor;
  onRetry: (uploadId: string) => void;
  /** What else a file can do, under its name. */
  fileAction?: (item: RowAttachment) => ReactNode;
}) {
  const { t } = useT("editor");
  const [items, setItems] = useState(() => listRowAttachments(editor.state.doc));
  useEffect(() => {
    let doc = editor.state.doc;
    const read = () => {
      if (editor.state.doc === doc) return;
      doc = editor.state.doc;
      const next = listRowAttachments(doc);
      // Typing moves the marks but adds none: nothing to draw while empty.
      setItems((current) => (current.length === 0 && next.length === 0 ? current : next));
    };
    setItems(listRowAttachments(doc));
    editor.on("transaction", read);
    return () => {
      editor.off("transaction", read);
    };
  }, [editor]);
  const [preview, setPreview] = useState<PreviewSource | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const images = items.filter((item) => item.kind === "image");
  const ordered = [...images, ...items.filter((item) => item.kind === "file")];

  const remove = (item: RowAttachment) => {
    removeRowAttachment(editor, item.pos);
    editor.commands.focus();
  };

  return (
    <>
      {ordered.length > 0 && (
        <ul
          data-slot="composer-attachments"
          aria-label={t(($) => $.attachment_row.label)}
          // Two lines of thumbnails, then the row scrolls and the text stays.
          className="flex max-h-34 shrink-0 flex-wrap gap-2 overflow-y-auto px-3 pt-3 pb-0.5"
        >
          {ordered.map((item, index) => {
            const common = {
              item,
              onRemove: () => remove(item),
              onRetry: item.failed && item.uploadId ? () => onRetry(item.uploadId!) : undefined,
            };
            return item.kind === "image" ? (
              <ImageThumbnail
                key={item.uploadId ?? `${item.url}-${index}`}
                {...common}
                onOpen={(source) => {
                  setPreview(source);
                  setPreviewOpen(true);
                }}
              />
            ) : (
              <FileChip key={item.uploadId ?? `${item.url}-${index}`} {...common} action={fileAction?.(item)} />
            );
          })}
        </ul>
      )}
      {preview && (
        <AttachmentPreviewModal
          source={preview}
          open={previewOpen}
          onClose={() => setPreviewOpen(false)}
          onExitComplete={() => {
            setPreview(null);
            editor.commands.focus();
          }}
        />
      )}
    </>
  );
}

interface ItemProps {
  item: RowAttachment;
  onRemove: () => void;
  onRetry?: () => void;
}

function ImageThumbnail({ item, onRemove, onRetry, onOpen }: ItemProps & { onOpen: (source: PreviewSource) => void }) {
  const { t } = useT("editor");
  const { src, preview } = useInlineImage(item.url, item.filename);
  const mark = t(($) => $.attachment_row.image_mark, { number: item.number });
  return (
    <li className="relative size-14 shrink-0" data-upload={item.failed ? "failed" : item.uploading ? "uploading" : undefined}>
      <button
        type="button"
        aria-label={t(($) => $.attachment_row.open, { name: mark })}
        disabled={!preview}
        onClick={() => preview && onOpen(preview)}
        className={cn(
          "block size-14 cursor-pointer overflow-hidden rounded-lg border border-surface-border bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring",
          item.failed && "border-destructive",
        )}
      >
        {src && (
          <img
            src={src}
            alt={item.filename}
            className={cn("size-full object-cover", (item.uploading || item.failed) && "opacity-50")}
          />
        )}
        <span aria-hidden className="absolute bottom-0.5 left-0.5 rounded-full bg-background/85 px-1 text-micro font-medium text-foreground">
          #{item.number}
        </span>
      </button>
      <UploadState item={item} name={mark} onRetry={onRetry} />
      <RemoveButton name={mark} onRemove={onRemove} />
    </li>
  );
}

function FileChip({ item, onRemove, onRetry, action }: ItemProps & { action?: ReactNode }) {
  const Icon = fileIcon("", item.filename);
  return (
    <li
      className={cn(
        "relative flex h-14 max-w-56 shrink-0 items-center gap-2 rounded-lg border border-surface-border px-3 text-label text-muted-foreground",
        item.failed && "border-destructive",
      )}
      data-upload={item.failed ? "failed" : item.uploading ? "uploading" : undefined}
    >
      <Icon aria-hidden className={cn("size-4 shrink-0", (item.uploading || item.failed) && "invisible")} />
      <span className="flex min-w-0 flex-col items-start">
        <span className="max-w-full truncate">{item.filename}</span>
        {action}
      </span>
      <UploadState item={item} name={item.filename} onRetry={onRetry} file />
      <RemoveButton name={item.filename} onRemove={onRemove} />
    </li>
  );
}

/** Centred on a thumbnail, or in place of a file's icon. */
function UploadState({ item, name, onRetry, file }: { item: RowAttachment; name: string; onRetry?: () => void; file?: boolean }) {
  const { t } = useT("editor");
  const place = file ? "absolute top-1/2 left-1.5 -translate-y-1/2" : "absolute top-1/2 left-1/2 -translate-1/2";
  if (item.uploading) {
    return (
      <span role="status" aria-label={t(($) => $.upload.in_progress)} className={cn(place, "pointer-events-none p-1")}>
        <Loader2 aria-hidden className="size-4 animate-spin text-foreground motion-reduce:animate-none" />
      </span>
    );
  }
  if (!onRetry) return null;
  return (
    <button
      type="button"
      aria-label={t(($) => $.attachment_row.retry, { name })}
      title={t(($) => $.upload.failed_label, { filename: item.filename })}
      onClick={onRetry}
      className={cn(
        place,
        "grid size-6 cursor-pointer place-items-center rounded-md bg-background text-destructive outline-none focus-visible:ring-2 focus-visible:ring-ring",
      )}
    >
      <RotateCcw aria-hidden className="size-3.5" />
    </button>
  );
}

function RemoveButton({ name, onRemove }: { name: string; onRemove: () => void }) {
  const { t } = useT("editor");
  return (
    <button type="button" aria-label={t(($) => $.attachment_row.remove, { name })} onClick={onRemove} className={REMOVE_CLASS}>
      <X aria-hidden className="size-2.5" />
    </button>
  );
}
