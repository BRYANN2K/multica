"use client";

/** The message box of the start screen: words and a model; files, outside issues, the project and who takes it behind one menu. */

import { useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import type { DraftUpload } from "@multica/core/drafts";
import { attachmentToDraftUpload } from "@multica/core/drafts";
import { emptyStartDraft, useStartDraftStore, type StartDraft } from "@multica/core/dossier/start-store";
import type { Project } from "@multica/core/types";
import { isImeComposing } from "@multica/core/utils";
import { useActorName } from "@multica/core/workspace/hooks";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Button } from "@multica/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { Input } from "@multica/ui/components/ui/input";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { ArrowUp, Folder, Link2, Paperclip, Plus, UserRound, X } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../common/actor-avatar";
import { StorageLimitNotice } from "../billing/storage-limit-notice";
import { ContentEditor, FileDropOverlay, useFileDropZone, useUploadGate, type ContentEditorRef } from "../editor";
import { useCoordinatedUploads, type UploadDraftBinding } from "../editor/use-coordinated-uploads";
import { FactorySelect } from "../factory/select";
import { useT } from "../i18n";
import { AssigneePicker } from "../issues/components/pickers/assignee-picker";

export interface StartComposerRef {
  send: () => void;
}

const webAddress = (value: string): string | null => {
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
};

/** Uploads belong to the draft, not to this mount: one that ends after the screen closed is still kept. */
function bindingOf(workflowId: string): UploadDraftBinding {
  const draft = () => useStartDraftStore.getState().drafts[workflowId] ?? emptyStartDraft();
  const put = (attachments: DraftUpload[]) => useStartDraftStore.getState().edit(workflowId, { attachments });
  const replace = (id: string, next: (old: DraftUpload) => DraftUpload) => {
    if (draft().attachments.some((u) => u.clientUploadId === id)) {
      put(draft().attachments.map((u) => (u.clientUploadId === id ? next(u) : u)));
    }
  };
  return {
    registryKey: `studio-start:${workflowId}`,
    getUploads: () => draft().attachments,
    addUpload: (upload) => {
      if (!draft().attachments.some((u) => u.clientUploadId === upload.clientUploadId)) put([...draft().attachments, upload]);
    },
    settleUpload: (id, attachment) => replace(id, () => ({ ...attachmentToDraftUpload(attachment), clientUploadId: id })),
    failUpload: (id, error) =>
      replace(id, (old) => ({
        clientUploadId: id,
        status: "failed",
        filename: old.filename,
        size: old.size,
        contentType: old.contentType,
        error,
      })),
    removeUpload: (id) => put(draft().attachments.filter((u) => u.clientUploadId !== id)),
    getBody: () => draft().text,
    appendToBody: (markdown) =>
      useStartDraftStore.getState().edit(workflowId, { text: [draft().text.trimEnd(), markdown].filter(Boolean).join("\n\n") }),
  };
}

export function StartComposer({
  ref,
  workflowId,
  draft,
  onEdit,
  projects,
  project,
  by,
  control,
  sending,
  onSend,
}: {
  ref?: Ref<StartComposerRef>;
  workflowId: string;
  draft: StartDraft;
  onEdit: (patch: Partial<StartDraft>) => void;
  projects: readonly Project[];
  project: Project | undefined;
  /** Who takes it when nobody is chosen. */
  by: string | null;
  /** Stands beside the attach button, as in the other chats. */
  control?: ReactNode;
  sending: boolean;
  onSend: (text: string) => void;
}) {
  const { t } = useT("dossier");
  const editor = useRef<ContentEditorRef>(null);
  const [link, setLink] = useState<string | null>(null);
  const [badLink, setBadLink] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const [picking, setPicking] = useState(false);
  const { getActorName } = useActorName();
  const taker = draft.assignee ? getActorName(draft.assignee.type, draft.assignee.id) : by;
  const binding = useMemo(() => bindingOf(workflowId), [workflowId]);
  const editorGate = useUploadGate(editor);
  const { handleUpload, attachments, gate, storageRefusal, dismissStorageRefusal } = useCoordinatedUploads(
    binding,
    draft.attachments,
    {},
    editorGate,
    editor,
  );
  const drop = useFileDropZone({ onDrop: (files) => files.forEach((file) => editor.current?.uploadFile(file)) });
  const send = () => {
    if (sending || gate.isBlocked()) return;
    onSend(editor.current?.getMarkdown() ?? draft.text);
  };
  useImperativeHandle(ref, () => ({ send }));
  const addLink = () => {
    const url = webAddress(link ?? "");
    setBadLink(!url);
    if (!url) return;
    if (!draft.links.includes(url)) onEdit({ links: [...draft.links, url] });
    setLink(null);
  };
  const onLinkKey = (event: KeyboardEvent) => {
    if (isImeComposing(event)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      addLink();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setLink(null);
    }
  };

  return (
    <div className="shrink-0 p-3">
      <div {...drop.dropZoneProps} className="relative flex min-w-0 flex-col rounded-xl border bg-card shadow-surface focus-within:border-input">
        {draft.links.length > 0 && (
          <ul aria-label={t(($) => $.start.links)} className="flex min-w-0 flex-wrap gap-1.5 px-2.5 pt-3">
            {draft.links.map((url) => (
              <li key={url} className="flex h-6 max-w-full min-w-0 items-center gap-1 rounded-md border pr-0.5 pl-2 text-caption">
                <Link2 aria-hidden className="size-3 shrink-0 text-muted-foreground" />
                <span className="min-w-0 truncate" title={url}>{url.replace(/^https?:\/\//, "")}</span>
                <IconButton
                  variant="ghost"
                  size="icon-xs"
                  className="size-5"
                  label={t(($) => $.start.link_remove, { url })}
                  onClick={() => onEdit({ links: draft.links.filter((l) => l !== url) })}
                >
                  <X />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
        {/* Said only once chosen, or while it is missing: the box itself stays a box for words. */}
        {(!project || draft.projectId || draft.assignee || picking) && (
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 px-2.5 pt-3">
            {(!project || (draft.projectId && projects.length > 1)) && (
              <FactorySelect
                label={t(($) => $.start.project)}
                value={project?.id ?? ""}
                options={[
                  ...(project ? [] : [{ value: "", label: t(($) => $.start.project_choose) }]),
                  ...projects.map((p) => ({ value: p.id, label: p.title })),
                ]}
                onChange={(id) => id && onEdit({ projectId: id })}
                className={cn("max-w-full", !project && "text-warning")}
              />
            )}
            {(draft.assignee || picking) && (
              <AssigneePicker
                open={picking}
                onOpenChange={setPicking}
                assigneeType={draft.assignee?.type ?? null}
                assigneeId={draft.assignee?.id ?? null}
                onUpdate={({ assignee_type: type, assignee_id: id }) => onEdit({ assignee: type && id ? { type, id } : null })}
                trigger={
                  <span className="flex min-w-0 items-center gap-1 text-caption text-muted-foreground">
                    {draft.assignee ? (
                      <ActorAvatar actorType={draft.assignee.type} actorId={draft.assignee.id} size="xs" />
                    ) : (
                      <UserRound aria-hidden className="size-3.5 shrink-0" />
                    )}
                    <span className="truncate">{taker ?? t(($) => $.start.person_choose)}</span>
                  </span>
                }
              />
            )}
          </div>
        )}
        <div className="max-h-72 min-h-18 overflow-y-auto px-4 pt-3">
          <ContentEditor
            ref={editor}
            defaultValue={draft.text}
            ariaLabel={t(($) => $.start.message)}
            placeholder={t(($) => $.start.placeholder)}
            onUpdate={(text) => onEdit({ text })}
            debounceMs={0}
            flushPendingOnUnmount
            onSubmit={send}
            onUploadFile={handleUpload}
            onUploadingChange={gate.onUploadingChange}
            attachments={attachments}
          />
        </div>
        {storageRefusal && <StorageLimitNotice refusal={storageRefusal} onDismiss={dismissStorageRefusal} className="mx-2.5" />}
        {link !== null && (
          <div className="flex items-center gap-1.5 px-2.5 pt-1.5">
            <Input
              autoFocus
              type="url"
              value={link}
              aria-label={t(($) => $.start.link)}
              aria-invalid={badLink || undefined}
              placeholder="https://"
              className="h-7"
              onChange={(event) => {
                setBadLink(false);
                setLink(event.target.value);
              }}
              onKeyDown={onLinkKey}
            />
            <Button size="sm" variant="outline" onClick={addLink}>{t(($) => $.start.link_add)}</Button>
          </div>
        )}
        {badLink && link !== null && <p role="alert" className="px-3 pt-1 text-caption text-destructive">{t(($) => $.start.link_bad)}</p>}
        <div className="flex min-w-0 items-center gap-1 p-2">
          <input
            ref={files}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              const picked = Array.from(event.target.files ?? []);
              event.target.value = "";
              picked.forEach((file) => editor.current?.uploadFile(file));
            }}
          />
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button variant="ghost" size="icon-sm" className="shrink-0 text-muted-foreground" aria-label={t(($) => $.start.attach)} title={t(($) => $.start.attach)} />}
            >
              <Plus />
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start" className="w-auto min-w-52 max-w-80">
              <DropdownMenuItem onClick={() => files.current?.click()}>
                <Paperclip />
                {t(($) => $.start.file)}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setLink((was) => was ?? "")}>
                <Link2 />
                {t(($) => $.start.link)}
              </DropdownMenuItem>
              {projects.length > 1 && (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <Folder />
                    <span className="min-w-0 truncate">{project ? `${t(($) => $.start.project)} · ${project.title}` : t(($) => $.start.project_choose)}</span>
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="max-h-72 max-w-80 overflow-y-auto">
                    <DropdownMenuRadioGroup value={project?.id ?? ""} onValueChange={(id) => onEdit({ projectId: id as string })}>
                      {projects.map((p) => (
                        <DropdownMenuRadioItem key={p.id} value={p.id}>
                          <span className="min-w-0 truncate">{p.title}</span>
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              )}
              <DropdownMenuItem onClick={() => setPicking(true)}>
                <UserRound />
                <span className="min-w-0 truncate">{taker ? t(($) => $.start.person, { name: taker }) : t(($) => $.start.person_choose)}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {control}
          <IconButton
            variant="default"
            size="icon-sm"
            // eslint-disable-next-line no-restricted-syntax -- the composer send button
            className="ml-auto shrink-0 rounded-full"
            label={t(($) => $.start.send)}
            disabled={sending || gate.uploading}
            onClick={send}
          >
            {sending ? <Spinner className="size-3.5" /> : <ArrowUp />}
          </IconButton>
        </div>
        {drop.isDragOver && <FileDropOverlay />}
      </div>
    </div>
  );
}
