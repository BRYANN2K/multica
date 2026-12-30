"use client";

import { useQuery } from "@tanstack/react-query";
import { chatMessagesOptions } from "@multica/core/chat/queries";
import { issueAttachmentsOptions } from "@multica/core/issues/queries";
import type { Attachment } from "@multica/core/types";
import { FileText } from "@multica/ui/icons";
import { useOpenAttachment } from "../../issues/components/deliverables/use-open-attachment";
import { useTimeAgo, useT } from "../../i18n";
import { useBlockIssueId, useBlockSessionId } from "../panel-context";
import { BlockFrame, ROW_BUTTON, type BlockProps } from "./frame";

const SHOWN = 5;

/** The files of the chat, or of the task, the latest first. */
export function FilesBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  const timeAgo = useTimeAgo();
  const issueId = useBlockIssueId(block);
  const sessionId = useBlockSessionId(block);
  const { data: messages } = useQuery({ ...chatMessagesOptions(sessionId ?? ""), enabled: !!sessionId });
  const { data: attached } = useQuery({ ...issueAttachmentsOptions(issueId ?? ""), enabled: !!issueId && !sessionId });
  const all: Attachment[] = sessionId ? (messages ?? []).flatMap((m) => m.attachments ?? []) : (attached ?? []);
  const files = [...new Map(all.map((file) => [file.id, file])).values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const { open, modal } = useOpenAttachment();
  if (files.length === 0) return null;
  return (
    <BlockFrame block={block} title={t(($) => $.block.files)} icon={FileText} aside={<span className="tabular-nums">{files.length}</span>}>
      {files.slice(0, SHOWN).map((file) => (
        <button key={file.id} type="button" className={ROW_BUTTON} onClick={() => open(file)}>
          <span className="min-w-0 flex-1 truncate">{file.filename}</span>
          <span className="shrink-0 text-muted-foreground tabular-nums">{timeAgo(file.created_at)}</span>
        </button>
      ))}
      {modal}
    </BlockFrame>
  );
}
