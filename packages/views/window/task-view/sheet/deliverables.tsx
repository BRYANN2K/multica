"use client";

/** The files a task's comments delivered, as the task page collects and opens them. */

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { collectDeliverableFiles, deliverableInventoryFromAttachments, mergeDeliverableSources } from "@multica/core/attachments/deliverables";
import type { ImageSequenceBlock } from "@multica/core/attachments/image-sequence";
import { issueAttachmentsOptions, issueTimelineOptions } from "@multica/core/issues/queries";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import type { Issue } from "@multica/core/types";
import { collectPreviewSequence, PreviewSequenceProvider } from "../../../editor";
import { DeliverablesOverview } from "../../../issues/components/deliverables/deliverables-overview";
import { DESCRIPTION_BLOCK_ID } from "../../../issues/components/deliverables/deliverable-details";
import { useCopyDeliverableLink } from "../../../issues/components/deliverables/deliverable-link";
import { DeliverablesSection } from "../../../issues/components/deliverables/deliverables-section";
import { useNavigation } from "../../../navigation";

export function useDeliverables(issue: Issue) {
  const { data: attachments, isPending: attachmentsPending, isError: attachmentsFailed, refetch } = useQuery(issueAttachmentsOptions(issue.id));
  const { data: timeline, isPending: timelinePending, isError: timelineFailed } = useQuery(issueTimelineOptions(issue.id));
  const sources = useMemo(
    () => mergeDeliverableSources(deliverableInventoryFromAttachments(attachments ?? []), timeline ?? []),
    [attachments, timeline],
  );
  const files = useMemo(() => collectDeliverableFiles(sources), [sources]);
  const sequence = useMemo(() => {
    const blocks: ImageSequenceBlock[] = [{ id: DESCRIPTION_BLOCK_ID, content: issue.description, attachments, standalone: false }];
    for (const entry of sources) blocks.push({ id: entry.id, content: entry.content, attachments: entry.attachments });
    return collectPreviewSequence(blocks);
  }, [issue.description, attachments, sources]);
  return {
    files,
    sources,
    sequence,
    loading: files.length === 0 && (attachmentsPending || timelinePending),
    failed: files.length === 0 && (attachmentsFailed || timelineFailed),
    retry: () => void refetch(),
  };
}

/** The section of the task page, with its overview; nothing while nothing was delivered. */
export function DeliverableFiles({ issue, deliverables }: { issue: Issue; deliverables: ReturnType<typeof useDeliverables> }) {
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const [open, setOpen] = useState(false);
  const { files, sources, sequence } = deliverables;
  const commentById = useMemo(
    () => new Map(sources.filter((entry) => entry.type === "comment").map((entry) => [entry.id, entry] as const)),
    [sources],
  );
  const copyLink = useCopyDeliverableLink(issueRouteRef(issue));
  return (
    <PreviewSequenceProvider items={sequence} scope={issue.id}>
      <DeliverablesSection files={files} onOpenOverview={() => setOpen(true)} onCopyLink={copyLink} />
      <DeliverablesOverview
        open={open}
        onClose={() => setOpen(false)}
        returnKey={null}
        identifier={issue.identifier}
        files={files}
        commentById={commentById}
        onLocate={(origin) => {
          setOpen(false);
          // The comment a file came with is read on the task page.
          if (origin.kind === "comment") push(`${paths.issueDetail(issueRouteRef(issue))}#comment-${origin.commentId}`);
        }}
        onCopyLink={copyLink}
      />
    </PreviewSequenceProvider>
  );
}
