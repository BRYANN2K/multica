"use client";

import { FileText } from "@multica/ui/icons";
import { useT } from "../../i18n";
import { textOf } from "./config";
import { BlockFrame, type BlockProps } from "./frame";

export function NoteBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  const text = textOf(block.config?.text);
  if (!text) return null;
  return (
    <BlockFrame block={block} title={t(($) => $.block.note)} icon={FileText}>
      <p className="text-caption break-words whitespace-pre-wrap">{text}</p>
    </BlockFrame>
  );
}
