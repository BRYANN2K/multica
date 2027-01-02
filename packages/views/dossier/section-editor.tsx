"use client";

/**
 * Writing one section by hand. The words are kept as they are typed, and saved
 * over the version they were begun from: when somebody wrote in between, both
 * texts are shown and nothing is overwritten until the person says so.
 */

import { useRef, useState } from "react";
import { toast } from "sonner";
import { clientErrorMessage } from "@multica/core/api";
import { sectionConflict, useWriteDossierSection } from "@multica/core/dossier/queries";
import type { IssueDossierSection } from "@multica/core/dossier/schema";
import { useDossierSectionStore } from "@multica/core/dossier/section-store";
import type { Attachment } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { ContentEditor, type ContentEditorRef } from "../editor";
import { useT } from "../i18n";
import { RevisionConflictCompare } from "../issues/components/revision-conflict-compare";

export function SectionEditor({
  issueId,
  section,
  by,
  attachments,
  onClose,
}: {
  issueId: string;
  section: IssueDossierSection;
  /** Who wrote it last, for what is said when it changed underneath. */
  by: string | null;
  attachments?: Attachment[];
  onClose: () => void;
}) {
  const { t } = useT("dossier");
  const stored = useDossierSectionStore((s) => s.drafts[issueId]?.[section.key]);
  const setDraft = useDossierSectionStore((s) => s.setDraft);
  const [begun] = useState({ text: section.body, base: section.body, version: section.version });
  const draft = stored ?? begun;
  const editor = useRef<ContentEditorRef>(null);
  /** The editor keeps its own text; a new round gives it another one. */
  const [round, setRound] = useState(0);
  const write = useWriteDossierSection(issueId);
  const saving = useRef(false);
  const [refused, setRefused] = useState<{ content: string; version: string } | null>(null);

  // Known from the live task, or from the refusal when that came first.
  const other =
    refused && refused.version !== draft.version
      ? refused
      : section.version !== draft.version
        ? { content: section.body, version: section.version }
        : null;

  const close = () => {
    setDraft(issueId, section.key, null);
    onClose();
  };
  const save = async (text: string, version: string) => {
    if (saving.current) return;
    saving.current = true;
    // Kept before it leaves: the card may be gone when the answer comes.
    setDraft(issueId, section.key, { ...draft, text });
    try {
      await write.mutateAsync({ key: section.key, content: text, base_version: version });
      const now = useDossierSectionStore.getState().drafts[issueId]?.[section.key];
      // Typed on while it was saving: that stays a draft.
      if (!now || now.text === text) close();
    } catch (error) {
      const conflict = sectionConflict(error);
      if (conflict) setRefused(conflict);
      else toast.error(t(($) => $.view.save_failed), { description: clientErrorMessage(error) });
    } finally {
      saving.current = false;
    }
  };
  const submit = () => {
    const text = editor.current?.getMarkdown() ?? draft.text;
    if (other) return;
    if (text.trim() === draft.base.trim()) return close();
    void save(text, draft.version);
  };

  return (
    <div
      className="flex min-w-0 flex-col gap-2"
      onKeyDown={(event) => {
        // What was typed stays: opening the section again finds it.
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          event.stopPropagation();
          if ((editor.current?.getMarkdown() ?? draft.text).trim() === draft.base.trim()) close();
          else onClose();
        }
      }}
    >
      {other ? (
        <RevisionConflictCompare
          title={t(($) => (by ? $.conflict.title_by : $.conflict.title), { name: by ?? "" })}
          serverLabel={t(($) => $.conflict.theirs)}
          localLabel={t(($) => $.conflict.mine)}
          serverValue={other.content}
          localValue={draft.text}
          serverAction={
            <Button size="xs" variant="outline" onClick={close}>{t(($) => $.conflict.take_theirs)}</Button>
          }
          localAction={
            <Button size="xs" variant="outline" disabled={write.isPending} onClick={() => void save(draft.text, other.version)}>
              {t(($) => $.conflict.keep_mine)}
            </Button>
          }
          footer={
            <Button
              size="xs"
              onClick={() => {
                setDraft(issueId, section.key, {
                  text: [other.content, draft.text].filter((part) => part.trim()).join("\n\n"),
                  base: other.content,
                  version: other.version,
                });
                setRefused(null);
                setRound((n) => n + 1);
              }}
            >
              {t(($) => $.conflict.keep_both)}
            </Button>
          }
        />
      ) : (
        <>
          <div className="min-h-16 rounded-md border bg-background px-3 py-2 focus-within:border-input">
            <ContentEditor
              key={round}
              ref={editor}
              defaultValue={draft.text}
              ariaLabel={section.title}
              placeholder={t(($) => $.view.write_here)}
              onUpdate={(text) => setDraft(issueId, section.key, { ...draft, text })}
              onSubmit={submit}
              flushPendingOnUnmount
              onReady={() => editor.current?.focus("end")}
              attachments={attachments}
            />
          </div>
          <div className="flex items-center gap-2">
            <Button size="xs" disabled={write.isPending} onClick={submit}>{t(($) => $.view.save)}</Button>
            <Button size="xs" variant="ghost" onClick={close}>{t(($) => $.view.cancel)}</Button>
          </div>
        </>
      )}
    </div>
  );
}
