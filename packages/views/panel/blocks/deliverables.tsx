"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { collectDeliverableFiles } from "@multica/core/attachments/deliverables";
import { issueTimelineOptions } from "@multica/core/issues/queries";
import { Folder } from "@multica/ui/icons";
import { displayDeliverableFiles } from "../../issues/components/deliverables/deliverable-kind";
import { useOpenAttachment } from "../../issues/components/deliverables/use-open-attachment";
import { useT } from "../../i18n";
import { useBlockIssueId } from "../panel-context";
import { BlockFrame, ROW_BUTTON, type BlockProps } from "./frame";

const SHOWN = 5;

export function DeliverablesBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  const issueId = useBlockIssueId(block);
  const { data: timeline } = useQuery({ ...issueTimelineOptions(issueId ?? ""), enabled: !!issueId });
  const files = useMemo(() => displayDeliverableFiles(collectDeliverableFiles(timeline ?? [])), [timeline]);
  const { open, modal } = useOpenAttachment();
  if (files.length === 0) return null;
  return (
    <BlockFrame block={block} title={t(($) => $.block.deliverables)} icon={Folder} aside={<span className="tabular-nums">{files.length}</span>}>
      {files.slice(0, SHOWN).map((file) => (
        <button key={file.key} type="button" className={ROW_BUTTON} onClick={() => open(file.latest)}>
          <span className="min-w-0 flex-1 truncate">{file.latest.filename}</span>
          {file.versions.length > 1 && <span className="shrink-0 text-muted-foreground tabular-nums">{t(($) => $.deliverables.version, { count: file.versions.length })}</span>}
        </button>
      ))}
      {modal}
    </BlockFrame>
  );
}
