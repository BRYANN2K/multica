"use client";

/**
 * The request of a task, edited as on the task page: the same save, live
 * editing, uploads and conflict handling. Comment annotations stay on that
 * page, beside its comments.
 */

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { contentReferencesAttachment, type Attachment, type Issue } from "@multica/core/types";
import { issueAttachmentsOptions } from "@multica/core/issues/queries";
import { usePlanStore } from "@multica/core/projects/plan-store";
import { useIssueTextSave } from "@multica/core/issues/use-issue-text-save";
import { Button } from "@multica/ui/components/ui/button";
import { FileUploadButton } from "@multica/ui/components/common/file-upload-button";
import { cn } from "@multica/ui/lib/utils";
import { StorageLimitNotice } from "../../../billing/storage-limit-notice";
import { useDocCollab } from "../../../docs/components/use-doc-collab";
import { ContentEditor, FileDropOverlay, ReadonlyContent, useEditorUpload, useFileDropZone, type ContentEditorRef } from "../../../editor";
import { useT } from "../../../i18n";
import { AutopilotDescriptionBlock } from "../../../issues/components/autopilot-description-block";
import { withoutCriteriaBlock } from "../../../issues/components/criteria/criteria-block";
import { DescriptionReading, useDescriptionReading } from "../../../issues/components/criteria/description-reading";
import { IssueUnsavedBar } from "../../../issues/components/issue-unsaved-bar";
import { RevisionConflictCompare } from "../../../issues/components/revision-conflict-compare";
import { useLiveDescriptionBackup } from "../../../issues/components/use-live-description-backup";

/**
 * `footer` shares the line of the upload button. The criteria block is left out
 * while nobody writes, as on the task page: the views show it beside.
 */
export function TaskDescription({ issue, readOnly, footer }: { issue: Issue; readOnly: boolean; footer?: React.ReactNode }) {
  const { t } = useT("factory");
  const { data: attachments, isLoading } = useQuery(issueAttachmentsOptions(issue.id));
  const table = usePlanStore((s) => s.settings.verdictTable);
  const body = readOnly ? (
    <>
      {issue.description?.trim() ? (
        <ReadonlyContent
          content={withoutCriteriaBlock(issue.description, table) ?? issue.description}
          attachments={attachments}
          attachmentsLoading={isLoading}
        />
      ) : (
        <p className="text-label text-muted-foreground">{t(($) => $.view.no_request)}</p>
      )}
      {footer}
    </>
  ) : (
    <EditableDescription key={issue.id} issue={issue} attachments={attachments} attachmentsLoading={isLoading} footer={footer} />
  );
  return issue.autopilot_origin ? <AutopilotBody issue={issue} readOnly={readOnly}>{body}</AutopilotBody> : body;
}

function AutopilotBody({ issue, readOnly, children }: { issue: Issue; readOnly: boolean; children: React.ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <AutopilotDescriptionBlock
      origin={issue.autopilot_origin!}
      description={issue.description}
      expanded={expanded}
      instantReveal={false}
      onExpandedChange={setExpanded}
      collapseRevealId={`description:${issue.id}`}
      showAutopilotLink={!readOnly}
    >
      {children}
    </AutopilotDescriptionBlock>
  );
}

function EditableDescription({
  issue,
  attachments,
  attachmentsLoading,
  footer,
}: {
  issue: Issue;
  attachments?: Attachment[];
  attachmentsLoading: boolean;
  footer?: React.ReactNode;
}) {
  const { t } = useT("issues");
  const id = issue.id;
  const editorRef = useRef<ContentEditorRef>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const save = useIssueTextSave(id, "description", issue);
  const { uploadWithToast, storageRefusal, dismissStorageRefusal } = useEditorUpload({ inlineStorageNotice: true });
  // Uploads start unattached and are bound by the next save that still names them.
  const pending = useRef<Attachment[]>([]);
  const [uploaded, setUploaded] = useState<Attachment[]>([]);
  const upload = async (file: File) => {
    const result = await uploadWithToast(file);
    if (result) {
      pending.current = [...pending.current, result];
      setUploaded(pending.current);
    }
    return result;
  };
  const all = uploaded.length > 0 ? [...(attachments ?? []), ...uploaded] : attachments;
  const filesIn = (markdown: string) => pending.current.filter((a) => contentReferencesAttachment(markdown, a)).map((a) => a.id);
  const drop = useFileDropZone({ onDrop: (files) => files.forEach((file) => editorRef.current?.uploadFile(file)) });

  const collab = useDocCollab(id, issue.description ?? "", "issue", true);
  const live = collab.mode === "live" ? collab : null;
  const [readyFor, setReadyFor] = useState<number | null>(null);
  const [soloHeld, setSoloHeld] = useState(false);
  useLiveDescriptionBackup(live, issue.description ?? "", save, filesIn);
  const unsaved = live?.unsent ? undefined : save.unsaved;
  const status = live?.unsent ? "offline" : save.status;
  const showLive = !!live?.ready && readyFor === live.generation && !soloHeld && !unsaved;
  const draft = (markdown: string, base: string) => save.save({ text: markdown, base, attachmentIds: filesIn(markdown) });
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const carried = collab.mode === "solo" ? (collab.carried ?? null) : null;
  useEffect(() => {
    // Typed into a live session that never connected: saved as a solo edit.
    if (carried !== null) draftRef.current(carried, issue.description ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per carried draft
  }, [carried]);
  const discard = () => {
    editorRef.current?.flushPendingUpdate();
    save.discard();
    editorRef.current?.adoptContent(issue.description ?? "");
  };
  const hold = (editing: boolean) => setSoloHeld(editing && !showLive);
  const reading = useDescriptionReading({ id, description: unsaved?.text ?? save.sending ?? issue.description ?? "", on: true });
  const asRead = reading.without !== null && !reading.editing && status === "saved";

  return (
    <div
      {...drop.dropZoneProps}
      data-testid="task-description"
      className="relative"
      onFocusCapture={(event) => hold(!noticeRef.current?.contains(event.target))}
      onBlurCapture={(event) => {
        const next = event.relatedTarget;
        if (!event.currentTarget.contains(next) || noticeRef.current?.contains(next)) hold(false);
        // A menu or a dialog of the editor is still the editor.
        const away =
          !event.currentTarget.contains(next) &&
          !event.currentTarget.contains(document.activeElement) &&
          !(next as Element | null)?.closest("[data-base-ui-portal], [role=dialog], [role=menu], [role=listbox]");
        if (away) reading.leave(editorRef.current?.getMarkdown());
      }}
      onDropCapture={() => reading.edit()}
    >
      {asRead && (
        <DescriptionReading
          text={reading.without ?? ""}
          attachments={all}
          attachmentsLoading={attachmentsLoading}
          onEdit={() => reading.edit(() => editorRef.current?.focus())}
        />
      )}
      <div hidden={asRead}>
      {live?.ready && (
        <div hidden={!showLive}>
          <ContentEditor
            ref={showLive ? editorRef : undefined}
            key={`${id}:${live.generation}`}
            collaboration={live.collaboration}
            onReady={() => setReadyFor(live.generation)}
            placeholder={t(($) => $.detail.desc_placeholder)}
            enableSlashCommands
            slashCommandMode="blocks"
            onUploadFile={upload}
            currentIssueId={id}
            attachments={all}
            attachmentsLoading={attachmentsLoading}
          />
        </div>
      )}
      {!showLive && (
        <ContentEditor
          ref={editorRef}
          key={id}
          value={unsaved?.text ?? save.sending ?? issue.description ?? ""}
          placeholder={t(($) => $.detail.desc_placeholder)}
          enableSlashCommands
          slashCommandMode="blocks"
          onUpdate={draft}
          onUploadFile={upload}
          debounceMs={1500}
          flushPendingOnUnmount
          currentIssueId={id}
          attachments={all}
          attachmentsLoading={attachmentsLoading}
        />
      )}
      </div>
      {storageRefusal && (
        <StorageLimitNotice refusal={storageRefusal} onDismiss={dismissStorageRefusal} onRetry={(file) => editorRef.current?.uploadFile(file)} className="mt-2" />
      )}
      <div ref={noticeRef} className={cn("contents")}>
        {status !== "saved" && status !== "conflict" && (
          <IssueUnsavedBar field="description" status={status} saving={save.saving} onRetry={save.retry} onDiscard={discard} />
        )}
        {status === "conflict" && unsaved && (
          <RevisionConflictCompare
            className="mt-2"
            title={t(($) => $.revision.compare_description)}
            serverLabel={t(($) => $.revision.server_version)}
            localLabel={t(($) => $.revision.local_version)}
            serverValue={issue.description ?? ""}
            localValue={unsaved.text}
            serverAction={
              <Button type="button" size="sm" variant="outline" disabled={save.saving} onClick={discard}>
                {t(($) => $.revision.use_server)}
              </Button>
            }
            localAction={
              <Button type="button" size="sm" variant="outline" disabled={save.saving} onClick={save.overwrite}>
                {t(($) => $.revision.keep_local)}
              </Button>
            }
          />
        )}
      </div>
      <div className="mt-1.5 flex items-center justify-between gap-2">
        <div className="min-w-0">{footer}</div>
        <FileUploadButton size="sm" multiple onSelect={(file) => reading.edit(() => editorRef.current?.uploadFile(file))} />
      </div>
      {drop.isDragOver && <FileDropOverlay />}
    </div>
  );
}
